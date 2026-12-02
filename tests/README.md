# Stockwatch tests

The tests load the real app (`index.html` and every file in `js/`) into a simulated browser with a
**fake database**, so they never touch real data. The morning email tests use the logic straight from
`supabase/functions/morning-digest/index.ts`.

Run them on this computer:

```
npm test
```

GitHub also runs them on every push (`.github/workflows/test.yml`). A red X next to a commit on GitHub
means a test failed; open the **Actions** tab to see which one.

| File | Covers |
| --- | --- |
| `basics.test.mjs` | money format, units and invoice shorthand, pack sizes, the pasted-list reader, product matching, estimated expiry |
| `screens.test.mjs` | every screen and Decisions tab renders, empty-business screens, sign-in states, Enter key, old-cache startup |
| `stock.test.mjs` | Today grouping, Stock list, product page, throw away expired, quick refresh, reorders in whole packs |
| `receive-count.test.mjs` | receiving with packs, import review, invoice scan request, stock counts, first-run setup, demo never writes |
| `locations.test.mjs` | location switcher, switching, adding with copied products/suppliers/menu, duplicate names, All locations numbers |
| `team.test.mjs` | what owners, managers and staff see, loading invited locations, invites, removing, "by sam" history, the staff SQL rules |
| `push.test.mjs` | Phone alerts card on unsupported/blocked/off/on devices, turning on and off, preferences, test alert, service worker |
| `lockdown.test.mjs` | loading through sw_load, staff send no money, staff screens show no dollars, Menu page and cost field hidden from staff |
| `database.test.mjs` | the real SQL setup files on a real Postgres engine (PGlite): what owners, managers, staff and outsiders can read and do |
| `square.test.mjs` | Square order parsing and matching, recording sales and recipes on a real Postgres engine, tokens off-limits, the Square card |
| `month-end.test.mjs` | month-end math on a real Postgres engine (checked against a hand calculation), the Month end tab, accountant CSV, monthly email switch |
| `orders.test.mjs` | purchase orders: create from reorders, send, receive with packs/short/damaged/late, credit request, Today due, who can see them (real Postgres) |
| `launch.test.mjs` | a brand-new company: the getting-started checklist ticking off, hiding it, the Help page, Send feedback, privacy page, feedback rules (real Postgres) |
| `offline.test.mjs` | no signal: changes saved on the phone and sent in order later, undo, refused changes shown, opening from the saved copy, friendly messages; error reports; the service worker; error-report rules (real Postgres) |
| `walkthrough.test.mjs` | fixes from the café walkthrough: receiving fills in known products and never changes them or records $0, fixing a wrong entry (and the SQL on real Postgres), Sales picker, Stock filters, one-line checklist |
| `backup.test.mjs` | nightly backup: the restore check (counts and comparison), restore prep on real Postgres, encrypted before upload and nothing readable in public logs |
| `digest.test.mjs` | monthly summary email, phone alert text, morning email: expiring, order today, price increases, subject and body, time zones |
| `helpers.mjs` | the test browser and fake database |

To add a test, copy one from the file that covers the same area; `loadSample(app)` gives you the sample café.
