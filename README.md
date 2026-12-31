# Soya System Manager

Next.js application for the shared Soya customer ledger. Supabase PostgreSQL is the source of truth; ledger edits remain
local drafts until **Save** is selected.

## Database migrations

Apply the files in `supabase/migrations` to the target Supabase project in order. The ledger save function is in
`0003_atomic_ledger_save.sql`; period snapshot restore is in `0004_restore_period_snapshot.sql`; complete backup restore
is in `0005_restore_full_backup.sql`; automatic open-period creation is in `0006_automatic_open_period.sql`. Apply every
migration in order. Authenticated table permissions are in `0007_authenticated_table_grants.sql`; row-level security
policies continue to restrict reads and writes by role. Batched ledger and product saves are in
`0008_batch_saves.sql`. The restore migrations add functions and do not alter or remove existing records. A backup
restore intentionally replaces business data, so use only after validating the preview and confirmation. Migration
`0009_editable_opening_balance.sql` enables staff, admin, and owner users to edit and audit open-period previous balances.
`0010_historical_ledger_edits.sql` enables audited corrections to closed ledgers and propagates corrected balances
through later periods, appending corrected snapshot revisions and updating the current open-period carry-forward.
Apply it after migrations `0001`–`0009` and before deploying the historical-ledger UI.
`0011_bulk_customer_management.sql` adds atomic bulk customer creation and archiving. Apply it after `0010` before
deploying the bulk customer-management UI. `0012_dashboard_inventory_summaries.sql` adds RLS-respecting database
aggregates used by the dashboard and inventory views; apply it after `0011` before deploying the optimized loaders.
`0013_balde_adjustment_tracking.sql` stores Balde adjustments separately from the original order and audits each saved
adjustment; apply it after `0012` before deploying the updated ledger.
`0014_product_settings_rpc.sql` is a standalone repair for a missing or stale price and threshold save RPC. It recreates the function and refreshes the PostgREST schema cache; it can be run after the base schema migration when Settings reports that `save_product_settings` is missing.
`0015_reprice_open_period.sql` updates saved line prices in the open period when product prices change, records the recalculation in the audit log, and preserves all closed-period snapshots.
`0016_inventory_reporting.sql` adds closed-period usage reporting for tracked stock items.
`0017_business_expenses.sql` adds business expense tracking and includes expenses in full backups.
`0018_historical_balde_reduction_fix.sql` allows reducing historical Balde orders in the same save that raises a customer's base initial order.

Full backup version 2 includes profile/role metadata but no Auth credentials. Restore is Owner-only and requires the
backup's profile IDs to exist in the same Supabase Auth project.

## Ledger display

The ledger can switch between Cards and Table layouts, filter customers by name, and sort alphabetically or by a
custom drag-and-drop order. Choose **Edit order** to reveal drag and move controls; they stay hidden otherwise. Layout
and custom ordering preferences are saved in the current browser only. **Clear row** sits beside each customer name and
resets editable values to zero as an unsaved draft; individual numeric fields can also be emptied to set them to zero.
Save the row or all changes to commit edits.

## Customer management

Admins can add up to 500 customers at once by entering one name per line. Active customers can be selected and archived
in bulk; archiving preserves their ledger history and customers can be restored individually.

## Exports

The Balances report downloads the current period as a spreadsheet-ready CSV. The Backup page exports a versioned JSON backup of all business tables, including customer history and audit records; large tables are fetched in ordered pages. Only the Owner can restore a backup, after previewing it and confirming the replacement.

## Local checks

```sh
npm test
npx tsc --noEmit
npm run build
```

Keep Supabase credentials in `.env.local` or the hosting provider's server environment; never commit them.
