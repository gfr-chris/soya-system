# Soya System Manager

Next.js application for the shared Soya customer ledger. Supabase PostgreSQL is the source of truth; ledger edits remain
local drafts until **Save** is selected.

## Database migrations

Apply the files in `supabase/migrations` to the target Supabase project in order. In particular, apply
`0003_atomic_ledger_save.sql` before deploying this version: the ledger uses its database function to atomically save
ledger values, payments, and the audit event. The migration does not alter or remove existing records.

## Local checks

```sh
npm test
npx tsc --noEmit
npm run build
```

Keep Supabase credentials in `.env.local` or the hosting provider's server environment; never commit them.
