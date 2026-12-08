# TripSplit — collaborative multi-stop trip planner with fair expense settlement
Built for GDG IIT Patna × Hack2Skill. **Live:** _<your Vercel URL>_ · **Code:** _<your GitHub URL>_

Open the live site and tap **✨ Load demo trip** to get the Rajasthan scenario (Delhi → Jaipur → Ajmer → Pushkar → Udaipur, Neha joins on Day 4).

## Features
- Trips with origin, destination, dates, currency; join by **code or invite link**; Admin / Member roles
- Join mid-trip (join date recorded, IST); admin can mark people **left** or active again, add people by name
- Route: any number of stops; add (also in the middle), edit, delete, reorder; arrival/departure, stay duration, notes; **travel mode per leg** (car/cab, bus, train, flight, bike, walk)
- Expenses: equal or exact split, category, date, single payer, fixed/pre-booked costs, admin override for out-of-dates people
- Live balances, final report: total, paid vs consumed, category doughnut, day-wise bar chart, minimal settlement
- **Extras:** realtime sync (Supabase Realtime), demo trip loader, WhatsApp/clipboard share of the settlement, mobile-first UI

## Tech
Static frontend (HTML + ES modules, Chart.js) · Supabase (Postgres, Row Level Security, Realtime, anonymous auth) · esbuild for the money engine · Vercel.

## Setup
1. Create a Supabase project; run `schema.sql` in the SQL editor; enable **Authentication → Providers → Anonymous sign-ins**.
2. `cp .env.example .env`, fill `SUPABASE_URL` and `SUPABASE_ANON_KEY` (the public anon key; never use service_role).
3. `npm install && npm test && SUPABASE_URL=... SUPABASE_ANON_KEY=... npm run build`, then serve `dist/` (or import the repo into Vercel and set the two env vars; build/output are in `vercel.json`).

## How the logic works
- **Money** is integer paise end to end; no floats. `lib/money.ts` is pure, deterministic code (no LLM touches money).
- **Rounding:** equal splits give each person `floor(total/n)` and hand the leftover paise out one each, starting at an offset derived from the expense id, so shares always sum exactly to the total and the extra paisa rotates fairly.
- **Late joiner / early leaver:** a person is included by default only in expenses dated on or after their join day and on or before their last day (both inclusive). Only an admin can include someone outside those dates; the database enforces this too. Shares are stored per expense, so later joins/leaves never rewrite history.
- **Balances:** `paid − own shares`; a payer's own share cancels automatically.
- **Settlement:** finds the maximum number of disjoint groups whose balances cancel exactly (bitmask DP). Each group of k people needs k−1 payments, which gives the true minimum count for up to 20 people with non-zero balances (greedy fallback above that). Circular debts vanish.
- **Concurrency:** every record is its own row (no whole-trip blobs); expenses are written atomically by a server function; stop reordering is one atomic statement; Realtime refreshes all clients. Simultaneous reorders: last write wins on order, nothing is lost.
- **Security:** Row Level Security limits reads to trip members; all sensitive writes go through `SECURITY DEFINER` functions that check membership/admin and that the trip is still open. A closed trip is read-only.

## Testing
`npm test`: 11 tests incl. a 3,000-trip fuzz that checks balances sum to zero, settlements clear every balance, and payment count equals an independent brute-force minimum.

## AI assistance
Developed with AI assistance (Claude). Open-source libraries: Supabase JS, Chart.js, esbuild, tsx.

## Screenshots
_Add screenshots here before submitting._

### Integration tests (run during development)
Beyond the unit tests, `tests/integration/` holds a 29-check PostgreSQL security/logic suite (RLS, admin-only actions, late-joiner rule, closed-trip lock) and a 34-step headless-browser end-to-end test (Playwright against PostgREST + the real schema): demo trip, balances, route add/reorder/edit/delete, mode changes, exact/equal splits, two users, leave/late-join rules, close trip, report/charts, mobile layout.
