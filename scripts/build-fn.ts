// Bundler for the Functions that need esbuild plugins (neon.ts `bundler:`; neon's own esbuild step has no plugin or
// alias hook). Same esbuild options as `neon functions deploy` (utils/esbuild.js: bundle, esm, node, minify, CJS-interop
// banner) plus per-Function plugins:
//  - agents: embed-migrations (functions/agents/migrations.ts -> agents-server's drizzle/ files inlined, written to tmp
//    at start) and stub-embedded-streams (agents-server imports DurableStreamTestServer, i.e. @durable-streams/server
//    -> lmdb, a native addon, only for its embedded dev streams server, unused here: stubbed so lmdb isn't bundled).
//  - horton: dedupe-pi, and bundle-fixes, which rewrites three dependency lines at bundle time (no pnpm patch):
//    - jsdom (pulled in by agents-runtime's fetch_url tool) loads two files relative to its own dir at module load
//      (default-stylesheet.css, require.resolve('./xhr-sync-worker.js')); bundled, those paths don't exist and the
//      Function crashes on import. Inline the stylesheet; drop the (unused) sync-XHR worker path.
//    - agents-runtime tools.js requires turndown-plugin-gfm via createRequire + template literal (not bundled).
//    better-sqlite3 / sqlite-vec need nothing: they bundle, and their native addons only load if Horton's docs
//    knowledge base exists, which it doesn't in the Function.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';
import type { Plugin } from 'esbuild';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BANNER =
  "import{createRequire as ___cr}from'module';import{fileURLToPath as ___f}from'url';import{dirname as ___d}from'path';" +
  'const require=___cr(import.meta.url);const __filename=___f(import.meta.url);const __dirname=___d(__filename);';

function readTree(dir: string, root = dir, out: Record<string, string> = {}) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) readTree(p, root, out);
    else out[relative(root, p)] = readFileSync(p, 'utf8');
  }
  return out;
}

const embedMigrations: Plugin = {
  name: 'embed-migrations',
  setup(build) {
    const serverPkg = createRequire(join(ROOT, 'functions', 'agents', 'index.ts')).resolve('@electric-ax/agents-server/package.json');
    build.onLoad({ filter: /functions[\\/]agents[\\/]migrations\.ts$/ }, () => ({
      contents: `export const embeddedMigrations = ${JSON.stringify(readTree(join(dirname(serverPkg), 'drizzle')))};`,
      loader: 'js',
    }));
  },
};

const stubEmbeddedStreams: Plugin = {
  name: 'stub-embedded-streams',
  setup(build) {
    build.onResolve({ filter: /^@durable-streams\/server$/ }, () => ({ path: 'stub', namespace: 'stub-ds-server' }));
    build.onLoad({ filter: /.*/, namespace: 'stub-ds-server' }, () => ({
      contents: 'export class DurableStreamTestServer { constructor() { throw new Error("embedded Durable Streams server is not bundled"); } }',
      loader: 'js',
    }));
  },
};

// jsdom file -> [pattern, replacement(file path)]. Each must match exactly once (fail loudly if jsdom changes).
const JSDOM_FIXES: Array<[RegExp, RegExp, (file: string) => string]> = [
  [
    /jsdom[\\/]lib[\\/]jsdom[\\/]living[\\/]helpers[\\/]style-rules\.js$/,
    /fs\.readFileSync\(\s*path\.resolve\(__dirname, "\.\.\/\.\.\/browser\/default-stylesheet\.css"\),\s*\{ encoding: "utf-8" \}\s*\)/,
    (file) => JSON.stringify(readFileSync(resolve(dirname(file), '../../browser/default-stylesheet.css'), 'utf8')),
  ],
  // Sync XHR runs a worker script from jsdom's dir; unused here, so don't resolve it at load time.
  [
    /jsdom[\\/]lib[\\/]jsdom[\\/]living[\\/]xhr[\\/]XMLHttpRequest-impl\.js$/,
    /require\.resolve\("\.\/xhr-sync-worker\.js"\)/,
    () => 'null',
  ],
];

// agents-runtime's fetch_url tool loads turndown-plugin-gfm through createRequire with a template literal,
// which esbuild can't follow (left as a runtime require -> MODULE_NOT_FOUND). Make it a static import.
const RUNTIME_FIXES: Array<[RegExp, RegExp, (file: string) => string]> = [
  [
    /@electric-ax[\\/]agents-runtime[\\/]dist[\\/]tools\.js$/,
    /const require = createRequire\(import\.meta\.url\);\nconst \{ gfm \} = require\(`turndown-plugin-gfm`\);/,
    () => 'import __turndownGfm from "turndown-plugin-gfm";\nconst { gfm } = __turndownGfm;',
  ],
];

const bundleFixes: Plugin = {
  name: 'bundle-fixes',
  setup(build) {
    for (const [fileRe, pattern, replacement] of [...JSDOM_FIXES, ...RUNTIME_FIXES]) {
      build.onLoad({ filter: fileRe }, (args) => {
        const src = readFileSync(args.path, 'utf8');
        const out = src.replace(pattern, replacement(args.path));
        if (out === src) throw new Error(`bundle-fixes: pattern not found in ${args.path} (dependency changed?)`);
        return { contents: out, loader: 'js' };
      });
    }
  },
};

// One copy of pi-ai / pi-agent-core in the bundle. pnpm keeps several peer variants of them (since the UI package
// joined the workspace), so `functions/horton` and `@electric-ax/agents` resolved different copies; agents.ts's
// gateway `baseUrl` rewrite of pi-ai's model registry then missed the copy Horton runs on (401 from Anthropic).
// Resolve them from @electric-ax/agents' own location.
const AGENTS_DIR = dirname(createRequire(join(ROOT, 'functions', 'horton', 'index.ts')).resolve('@electric-ax/agents'));
const dedupePi: Plugin = {
  name: 'dedupe-pi',
  setup(build) {
    build.onResolve({ filter: /^@mariozechner\/pi-(ai|agent-core)(\/.*)?$/ }, (args) => {
      if (args.pluginData?.dedupePi) return undefined;
      return build.resolve(args.path, { kind: args.kind, resolveDir: AGENTS_DIR, pluginData: { dedupePi: true } });
    });
  },
};

const PLUGINS = {
  agents: [embedMigrations, stubEmbeddedStreams],
  horton: [dedupePi, bundleFixes],
} satisfies Record<string, Plugin[]>;

export async function buildFunction(slug: keyof typeof PLUGINS): Promise<Record<string, Uint8Array>> {
  const result = await esbuild.build({
    entryPoints: [join(ROOT, 'functions', slug, 'index.ts')],
    bundle: true,
    outfile: 'index.mjs',
    write: false,
    minify: true,
    format: 'esm',
    platform: 'node',
    banner: { js: BANNER },
    plugins: PLUGINS[slug],
    logLevel: 'warning',
  });
  return { 'index.mjs': result.outputFiles[0].contents };
}
