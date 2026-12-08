// Smoke helper: read an entity's main stream from the agents Function and answer one question about it.
//   node scripts/smoke-stream.mjs <entity-url> reply [--after-wake]  latest completed reply text (exit 1 if none);
//                                                                   --after-wake: only one begun after the last wake
//   node scripts/smoke-stream.mjs <entity-url> state <type> <key>   folded value as JSON (e.g. state:debate current)
//   node scripts/smoke-stream.mjs <entity-url> tool <name>          results of completed <name> tool calls
//   node scripts/smoke-stream.mjs <entity-url> last-wake            "<finished child url> <run_status>"
//   node scripts/smoke-stream.mjs <entity-url> runs                 "run-0=completed run-1=..."
//   node scripts/smoke-stream.mjs <entity-url> summary [n]          runs, wakes, state and the last n events
// Needs ELECTRIC_AGENTS_URL and AGENTS_TOKEN (scripts/smoke-env.sh exports both).
const [entity, query, ...args] = process.argv.slice(2);
const base = process.env.ELECTRIC_AGENTS_URL.replace(/\/$/, '');
const headers = { authorization: `Bearer ${process.env.AGENTS_TOKEN}` };

const events = [];
for (let offset = '-1'; ; ) {
  const res = await fetch(`${base}${entity}/main?offset=${encodeURIComponent(offset)}`, { headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`GET ${entity}/main: HTTP ${res.status}`);
  if (res.status === 200) events.push(...(await res.json()));
  const next = res.headers.get('stream-next-offset');
  if (res.headers.get('stream-up-to-date') === 'true' || !next || next === offset) break;
  offset = next;
}

// Fold the state-protocol events into rows (`seq` = index of the row's first insert, i.e. stream order).
const rows = new Map();
events.forEach((e, seq) => {
  const id = `${e.type}\0${e.key}`;
  if (e.headers?.operation === 'delete') rows.delete(id);
  else rows.set(id, { type: e.type, key: e.key, seq: rows.get(id)?.seq ?? seq, value: { ...rows.get(id)?.value, ...e.value } });
});
const ofType = (type) => [...rows.values()].filter((r) => r.type === type).sort((a, b) => a.seq - b.seq);
const lastWakeSeq = events.findLastIndex((e) => e.type === 'wake');
const textOf = (r) => events.filter((e) => e.type === 'text_delta' && e.value?.text_id === r.key).map((e) => e.value.delta).join('');
const runs = () => ofType('run').map((r) => `${r.key}=${r.value.status}`).join(' ');
const clip = (v, n = 160) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > n ? `${s.slice(0, n)}...` : s; };

let out;
if (query === 'reply') {
  const texts = ofType('text').filter((r) => r.value.status === 'completed' && (!args.includes('--after-wake') || r.seq > lastWakeSeq));
  out = texts.length ? textOf(texts.at(-1)) : undefined;
} else if (query === 'state') {
  const row = rows.get(`${args[0]}\0${args[1]}`);
  out = row && JSON.stringify(row.value);
} else if (query === 'tool') {
  const calls = ofType('tool_call').filter((r) => r.value.tool_name === args[0] && r.value.status === 'completed');
  out = calls.length ? calls.map((r) => r.value.result).join('\n') : undefined;
} else if (query === 'last-wake') {
  const child = events[lastWakeSeq]?.value?.finished_child;
  out = child && `${child.url} ${child.run_status}`;
} else if (query === 'runs') {
  out = runs();
} else if (query === 'summary') {
  const lines = [`${entity}: ${events.length} events; runs: ${runs() || 'none'}`];
  for (const r of ofType('wake')) lines.push(`  wake ${r.key}: ${r.value.source} ${r.value.finished_child?.run_status ?? ''}${r.value.timeout ? ' (timeout)' : ''}`);
  for (const r of rows.values()) if (r.type.startsWith('state:')) lines.push(`  ${r.type} ${r.key}: ${JSON.stringify(r.value, (k, v) => (typeof v === 'string' && v.length > 60 ? `<${v.length} chars>` : v))}`);
  const recent = events.filter((e) => !e.type.endsWith('_delta')).slice(-Number(args[0] ?? 6));
  lines.push('  last events:', ...recent.map((e) => `    ${e.type} ${e.key} ${e.headers?.operation ?? ''} ${clip(e.value?.status ?? e.value?.tool_name ?? '', 40)}`));
  out = lines.join('\n');
} else {
  throw new Error(`unknown query: ${query}`);
}
if (out === undefined || out === '') process.exit(1);
console.log(out);
