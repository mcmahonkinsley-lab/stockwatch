# Backups

Every night GitHub copies the whole Stockwatch database, **proves the copy restores** into an empty
database (every table with its rows, every security rule and function), encrypts it with your backup
password, and keeps it for **60 days**. The workflow is `.github/workflows/backup.yml`.

The repository is public, so the backups are encrypted (AES-256) and nothing readable goes into the logs.
Anyone could download the file, but without your password it's useless. **If you lose the password, the
backups can't be opened**, so keep it in a password manager.

## What's in a backup

| Included                                                                                                                   | Not included (set up again from this repository)                                                           |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Every Stockwatch table: products, stock, history, suppliers, menu, orders, counts, team, settings, feedback, error reports | The nightly jobs (morning email, cleanup): re-run `supabase/sql/morning-email.sql` and `error-reports.sql` |
| Every security rule and database function                                                                                  | The Vault secret for the morning email                                                                     |
| Sign-in accounts (emails and password hashes)                                                                              | Edge Functions: redeploy from `supabase/functions/`                                                        |

## One-time setup (about 10 minutes)

1. **Get the connection string.** In Supabase, click **Connect** at the top, choose **Session pooler**, and
   copy the URI. It looks like
   `postgresql://postgres.watmifdjgtbavzynbcaa:[YOUR-PASSWORD]@aws-0-….pooler.supabase.com:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with your database password. Forgot it? Supabase → Project Settings → Database →
   Reset database password. Nothing else in Stockwatch uses it.
2. **Choose a backup password**: at least 16 characters. Save it in your password manager first.
3. **Add both as secrets.** GitHub → the stockwatch repository → **Settings** → **Secrets and variables** →
   **Actions** → **New repository secret**:
   - Name `SUPABASE_DB_URL`, value: the connection string from step 1
   - Name `BACKUP_PASSWORD`, value: the password from step 2
     Secrets are type-in only: GitHub never shows them again, not even to you, and never in logs.
4. **Run it once now.** **Actions** → **Nightly backup** → **Run workflow**. In a few minutes it should be
   green. If it's red, GitHub emails you, and the step that failed says what to fix.

## Checking it's working

**Actions** → **Nightly backup**: a green tick for each night. Open one; under **Artifacts** there's
`stockwatch-backup-<date>`. GitHub also emails you if a nightly backup fails.

## Opening a backup

1. Download the artifact (a .zip) from the run's **Artifacts** section.
2. In PowerShell, in the stockwatch folder:

   ```powershell
   .\scripts\open-backup.ps1 "$HOME\Downloads\stockwatch-backup-2026-12-02.zip"
   ```

   It asks for the backup password and unpacks the backup next to the download.

## Restoring

**Most likely you need part of it back** (a deleted product, a location's history from before a mistake).
Open the backup and ask Claude in this project to bring back exactly what you need. It can restore one
table, or one location's rows, without touching anything else.

**Everything is gone** (the Supabase project was deleted or broken):

1. Create a new Supabase project. From its **Connect** → **Session pooler**, copy the URI (with the password):
   call it `NEW`.
2. Restore the sign-in accounts first (the business data points at them), then the data and rules
   (PowerShell, with the Postgres 17 tools installed):

   ```powershell
   pg_restore --data-only -d "NEW" auth.dump
   pg_restore --no-owner --no-privileges -d "NEW" public.dump
   ```

3. In the new project's SQL Editor run `supabase/sql/morning-email.sql` and `error-reports.sql` again
   (the nightly jobs), add the Vault secret, and redeploy the Edge Functions and their secrets.
4. Point the app at the new project: update `SUPABASE_URL` and `KEY` at the top of `js/core.js`, and the
   address in `.github/workflows/keepalive.yml`. Update the `SUPABASE_DB_URL` secret so backups continue.
