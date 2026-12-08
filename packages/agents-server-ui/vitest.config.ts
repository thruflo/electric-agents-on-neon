import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

// Tests resolve the same dependency graph as the bundle (vite.config's dedupe: one TanStack DB
// 1.0 across the UI and the published agents-runtime), with the same 0.6 compat shim as main.tsx.
export default defineConfig((env) =>
  mergeConfig(
    viteConfig(env),
    defineConfig({
      test: {
        passWithNoTests: true,
        setupFiles: [`./src/lib/tanstack-db-compat.ts`],
        coverage: {
          provider: `v8`,
          reporter: [`text`, `json`, `html`, `lcov`],
          include: [`src/**/*.{ts,tsx}`],
        },
      },
    })
  )
)
