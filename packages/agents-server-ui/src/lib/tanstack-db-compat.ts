import { TransactionScope } from '@tanstack/db'

// TanStack DB 1.0 compat for the published @electric-ax/agents-runtime (built against 0.6).
//
// The UI bundle dedupes @tanstack/db to 1.0 (needed by @neon/realtime-tanstack), so runtime code
// such as `createEntityStreamDB` runs on 1.0, where `transaction.isPersisted.promise` was replaced
// by `transaction.when('settled')`. Restore the old accessor on the Transaction prototype. A
// private TransactionScope keeps the probe transaction out of the default scope.
const probe = new TransactionScope().createTransaction({
  autoCommit: false,
  mutationFn: async () => {},
})
const proto = Object.getPrototypeOf(probe) as object

if (!(`isPersisted` in proto)) {
  Object.defineProperty(proto, `isPersisted`, {
    configurable: true,
    get(this: { when: (state: `settled`) => Promise<unknown> }) {
      return { promise: this.when(`settled`) }
    },
  })
}
