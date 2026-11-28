# Budget & Wealth Tracker

A single-page, no-build-step budget tool: set a budget, reconcile it against
your bank each month, and allocate leftover cash across savings/investment
accounts using rules you control. Data lives in your own Supabase project;
the site itself is static files on GitHub Pages.

## 1. Create the Supabase project

1. Go to https://supabase.com, sign in, **New project**.
2. Once it's up, open **SQL Editor > New query**, paste the contents of
   [`schema.sql`](schema.sql), and run it. This creates the tables and
   row-level-security policies that lock every row to your own account —
   nobody else can read or write your data even though the site is public.
3. Go to **Authentication > Providers** and confirm Email is enabled
   (it is by default). Optionally turn off "Confirm email" under
   **Authentication > Settings** if you don't want an email-confirmation
   step on first sign-up (fine for a single-user personal tool).
4. Go to **Settings > API**. Copy the **Project URL** and the
   **anon public** key (NOT the `service_role` key — never use that one
   here) into [`config.js`](config.js):

   ```js
   window.SUPABASE_CONFIG = {
     url: "https://xxxxxxxx.supabase.co",
     anonKey: "ey...",
   };
   ```

   The anon key is safe to commit — it's designed to be public. RLS is what
   actually protects your data.

## 2. Put it on GitHub Pages

1. Create a new **empty** GitHub repo (no README/license), e.g. `budget-tracker`.
2. From this folder:
   ```bash
   git remote add origin https://github.com/<you>/budget-tracker.git
   git push -u origin main
   ```
3. In the repo on GitHub: **Settings > Pages > Build and deployment > Source:
   Deploy from a branch**, branch `main`, folder `/ (root)`. Save.
4. Your site is live in a minute or two at
   `https://<you>.github.io/budget-tracker/`.

## 3. First run

1. Open the site, **Create account** with your email + a password.
2. **Accounts & Allocation**: add your checking/savings/investment accounts,
   set a starting balance, and set an allocation % (or fixed $) on whichever
   accounts should receive leftover cash each month.
3. **Budget**: add income/expense categories with planned amounts. Add
   keywords per category (e.g. "grocery, trader joe" for a Groceries
   category) so the CSV importer can auto-match transactions.
4. **Reconcile**: each month, export a transaction CSV from your bank and
   paste it in. Map the columns once, review the auto-categorized rows,
   then commit.
5. **Goals**: add targets, optionally linked to one of your accounts, to
   track progress and estimated time-to-goal based on your recent
   allocation pace.

## Letting Claude review your numbers

If you connect the Supabase MCP connector (in Claude's connector settings)
and authorize it against this project, Claude can query your tables
directly — via the Management/SQL API, not through the public site — to
review your budget, allocations, and goal pace and suggest adjustments,
without you having to paste numbers into chat each time.

## Notes

- This is a planning/tracking tool. It does not move real money or connect
  directly to your bank — allocation "transfers" just update the balances
  you track here; you still execute the actual transfer yourself.
- Nothing here is personalized financial/investment advice from an advisor;
  treat any guidance Claude gives as general education to use in your own
  decision-making.
