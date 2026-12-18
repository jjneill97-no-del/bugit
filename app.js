/* Personal Budget & Wealth Tracker — all app logic. Vanilla JS, no build step. */

const sb = window.supabase.createClient(window.SUPABASE_CONFIG.url, window.SUPABASE_CONFIG.anonKey);

const state = {
  user: null,
  accounts: [],
  categories: [],
  transactions: [],
  allocations: [],
  goals: [],
  profile: null,
  incomeSources: [],
  subscriptions: [],
  assets: [],
  k401Entries: [],
  budgetMonthOverrides: [],
  expandedAccounts: new Set(),
  expandedIncome: new Set(),
  budgetWizardOpen: false,
  tab: "dashboard",
  month: currentMonth(),
  importPreview: null, // { columns, mapping, rows, accountId }
  charts: {}, // Chart.js instances by canvas id, destroyed before re-render
};

// ───────────────────────────── utils ─────────────────────────────

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function shiftMonth(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(ym) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}
function fmtMoney(n) {
  n = Number(n) || 0;
  const neg = n < 0;
  const s = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (neg ? "-$" : "$") + s;
}
function parseMoneyStr(str) {
  if (str == null) return 0;
  let s = String(str).trim();
  if (!s) return 0;
  let neg = false;
  if (s.startsWith("(") && s.endsWith(")")) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[^0-9.\-]/g, "");
  let n = parseFloat(s) || 0;
  if (neg) n = -Math.abs(n);
  return n;
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function toast(msg, isError) {
  const el = document.createElement("div");
  el.className = "toast" + (isError ? " error" : "");
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}
function guessMapping(headers) {
  const lower = headers.map((h) => h.toLowerCase().trim());
  const find = (...names) => lower.findIndex((h) => names.some((n) => h.includes(n)));
  const mapping = headers.map(() => "ignore");
  const dateIdx = find("date"); if (dateIdx > -1) mapping[dateIdx] = "date";
  const descIdx = find("description", "memo", "payee", "name"); if (descIdx > -1) mapping[descIdx] = "description";
  const amtIdx = find("amount"); if (amtIdx > -1) mapping[amtIdx] = "amount";
  const debitIdx = find("debit", "withdrawal"); if (debitIdx > -1) mapping[debitIdx] = "debit";
  const creditIdx = find("credit", "deposit"); if (creditIdx > -1) mapping[creditIdx] = "credit";
  return mapping;
}
function guessCategory(desc) {
  const d = desc.toLowerCase();
  for (const c of state.categories.filter((c) => !c.is_archived)) {
    for (const kw of c.keywords || []) {
      if (kw && d.includes(kw.toLowerCase())) return c.id;
    }
  }
  return null;
}

// ───────────────────────────── data access ─────────────────────────────

async function loadAll() {
  const [acc, cat, txn, alloc, goal, prof, inc, subs, assets, k401, bmo] = await Promise.all([
    sb.from("accounts").select("*").order("sort_order"),
    sb.from("budget_categories").select("*").order("sort_order"),
    sb.from("transactions").select("*").order("txn_date", { ascending: false }),
    sb.from("allocations").select("*").order("created_at", { ascending: false }),
    sb.from("goals").select("*").order("created_at"),
    sb.from("profile").select("*").maybeSingle(),
    sb.from("income_sources").select("*").order("sort_order"),
    sb.from("subscriptions").select("*").order("sort_order"),
    sb.from("assets").select("*").order("sort_order"),
    sb.from("k401_entries").select("*").order("entry_date", { ascending: false }),
    sb.from("budget_month_overrides").select("*"),
  ]);
  for (const [name, r] of [["accounts", acc], ["categories", cat], ["transactions", txn], ["allocations", alloc], ["goals", goal], ["profile", prof], ["income sources", inc], ["subscriptions", subs], ["assets", assets], ["401k entries", k401], ["budget month overrides", bmo]]) {
    if (r.error) { toast(`Load failed (${name}): ${r.error.message}`, true); }
  }
  state.accounts = acc.data || [];
  state.categories = cat.data || [];
  state.incomeSources = inc.data || [];
  state.transactions = txn.data || [];
  state.allocations = alloc.data || [];
  state.goals = goal.data || [];
  state.profile = prof.data || null;
  state.subscriptions = subs.data || [];
  state.assets = assets.data || [];
  state.k401Entries = k401.data || [];
  state.budgetMonthOverrides = bmo.data || [];
}

async function insertRow(table, row) {
  const { data, error } = await sb.from(table).insert(row).select().single();
  if (error) { toast(`Save failed: ${error.message}`, true); return null; }
  return data;
}
async function updateRow(table, id, patch) {
  const { error } = await sb.from(table).update(patch).eq("id", id);
  if (error) { toast(`Update failed: ${error.message}`, true); return false; }
  return true;
}
async function deleteRow(table, id) {
  const { error } = await sb.from(table).delete().eq("id", id);
  if (error) { toast(`Delete failed: ${error.message}`, true); return false; }
  return true;
}
async function bulkUpdateRows(table, ids, patch) {
  if (!ids.length) return true;
  const { error } = await sb.from(table).update(patch).in("id", ids);
  if (error) { toast(`Update failed: ${error.message}`, true); return false; }
  return true;
}

// ───────────────────────────── auth ─────────────────────────────

async function doLogin(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) toast(error.message, true);
}
async function doSignup(email, password) {
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) { toast(error.message, true); return; }
  if (data.session) toast("Account created.");
  else toast("Check your email to confirm your account, then sign in.");
}
async function doLogout() {
  await sb.auth.signOut();
}

// ───────────────────────────── render shell ─────────────────────────────

function render() {
  const app = document.getElementById("app");
  if (!state.user) { app.innerHTML = renderLogin(); wireLogin(); return; }
  app.innerHTML = `
    <header class="top">
      <h1>Budget &amp; Wealth Tracker</h1>
      <div class="userline">${esc(state.user.email)} <button class="btn secondary" id="logoutBtn">Sign out</button></div>
    </header>
    <nav class="tabs">
      ${tabBtn("dashboard", "Dashboard")}
      ${tabBtn("income", "Income")}
      ${tabBtn("taxes", "Taxes")}
      ${tabBtn("budget", "Budget")}
      ${tabBtn("subscriptions", "Expenses")}
      ${tabBtn("accounts", "Accounts")}
      ${tabBtn("visuals", "Allocation")}
      ${tabBtn("assets", "Assets")}
      ${tabBtn("reconcile", "Reconcile")}
      ${tabBtn("goals", "Goals")}
      ${tabBtn("projections", "Projections")}
      ${tabBtn("profile", "Profile")}
    </nav>
    <div id="tabContent"></div>
  `;
  document.getElementById("logoutBtn").onclick = doLogout;
  document.querySelectorAll("nav.tabs button").forEach((b) => (b.onclick = () => { state.tab = b.dataset.tab; render(); }));
  renderTab();
}
function tabBtn(id, label) {
  return `<button data-tab="${id}" class="${state.tab === id ? "active" : ""}">${label}</button>`;
}
// Any autosave (one field committing) triggers a full re-render so computed totals
// stay current. Before that re-render destroys the DOM, pull whatever is currently
// sitting in every other editable field into state first, so a field the user hasn't
// blurred yet (and so hasn't saved) doesn't get wiped out by an unrelated save elsewhere.
function harvestPendingEdits() {
  const tables = { budget_categories: state.categories, accounts: state.accounts, goals: state.goals, income_sources: state.incomeSources, subscriptions: state.subscriptions, assets: state.assets, k401_entries: state.k401Entries, budget_month_overrides: state.budgetMonthOverrides };
  document.querySelectorAll("input.cell[data-table], select.cell[data-table], textarea.cell[data-table]").forEach((input) => {
    const { table, id, field, cast } = input.dataset;
    const list = tables[table];
    const row = list && list.find((r) => r.id === id);
    if (!row) return;
    let value = input.type === "checkbox" ? input.checked : input.value;
    if (cast === "number") value = parseFloat(value) || 0;
    if (cast === "array") value = String(value).split(",").map((s) => s.trim()).filter(Boolean);
    row[field] = value;
  });
}
function renderTab() {
  harvestPendingEdits();
  const c = document.getElementById("tabContent");
  Object.values(state.charts).forEach((ch) => ch && ch.destroy());
  state.charts = {};
  if (state.tab === "dashboard") { c.innerHTML = renderDashboard(); wireDashboard(); }
  else if (state.tab === "income") { c.innerHTML = renderIncomeSources(); wireIncomeSources(); }
  else if (state.tab === "taxes") { c.innerHTML = renderTaxes(); wireTaxes(); }
  else if (state.tab === "budget") { c.innerHTML = renderBudget(); wireBudget(); }
  else if (state.tab === "accounts") { c.innerHTML = renderAccounts(); wireAccounts(); }
  else if (state.tab === "reconcile") { c.innerHTML = renderReconcile(); wireReconcile(); }
  else if (state.tab === "subscriptions") { c.innerHTML = renderSubscriptions(); wireSubscriptions(); }
  else if (state.tab === "assets") { c.innerHTML = renderAssets(); wireAssets(); }
  else if (state.tab === "goals") { c.innerHTML = renderGoals(); wireGoals(); }
  else if (state.tab === "projections") { c.innerHTML = renderProjections(); wireProjections(); }
  else if (state.tab === "visuals") { c.innerHTML = renderVisuals(); wireVisuals(); }
  else if (state.tab === "profile") { c.innerHTML = renderProfile(); wireProfile(); }
}

// ───────────────────────────── login screen ─────────────────────────────

function renderLogin() {
  return `
  <div class="login-wrap">
    <h1>Budget &amp; Wealth Tracker</h1>
    <p class="sub">Your data is private to this account (row-level security) even though this site is public.</p>
    <label>Email</label>
    <input type="email" id="loginEmail" autocomplete="email" />
    <label>Password</label>
    <input type="password" id="loginPassword" autocomplete="current-password" />
    <div class="login-actions">
      <button class="btn" id="signInBtn">Sign in</button>
      <button class="btn secondary" id="signUpBtn">Create account</button>
    </div>
  </div>`;
}
function wireLogin() {
  document.getElementById("signInBtn").onclick = () =>
    doLogin(document.getElementById("loginEmail").value.trim(), document.getElementById("loginPassword").value);
  document.getElementById("signUpBtn").onclick = () =>
    doSignup(document.getElementById("loginEmail").value.trim(), document.getElementById("loginPassword").value);
}

// ───────────────────────────── month picker (shared) ─────────────────────────────

function monthPickerHTML(id) {
  return `<div class="month-picker">
    <button class="btn secondary" id="${id}_prev">&larr;</button>
    <strong>${monthLabel(state.month)}</strong>
    <button class="btn secondary" id="${id}_next">&rarr;</button>
  </div>`;
}
function wireMonthPicker(id) {
  document.getElementById(`${id}_prev`).onclick = () => { state.month = shiftMonth(state.month, -1); renderTab(); };
  document.getElementById(`${id}_next`).onclick = () => { state.month = shiftMonth(state.month, 1); renderTab(); };
}

// ───────────────────────────── dashboard ─────────────────────────────

function netWorth() {
  const accountsTotal = state.accounts.filter((a) => !a.is_archived).reduce((sum, a) => sum + (a.type === "debt" ? -accountEffectiveBalance(a) : accountEffectiveBalance(a)), 0);
  const assetsTotal = state.assets.filter((a) => !a.is_archived).reduce((sum, a) => sum + Number(a.current_value || 0), 0);
  return accountsTotal + assetsTotal;
}
function monthActuals(ym) {
  const txns = state.transactions.filter((t) => t.month === ym);
  const income = txns.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const expense = txns.filter((t) => t.amount < 0).reduce((s, t) => s + -t.amount, 0);
  return { income, expense, net: income - expense };
}
function monthPlanned(ym) {
  const taxCtx = buildIncomeTaxCtx();
  const amountFor = (c) => categoryPlannedForMonth(c, ym, taxCtx).amount;
  const income = state.categories.filter((c) => !c.is_archived && c.kind === "income").reduce((s, c) => s + amountFor(c), 0);
  const expense = state.categories.filter((c) => !c.is_archived && c.kind === "expense").reduce((s, c) => s + amountFor(c), 0);
  return { income, expense, net: income - expense };
}

function renderDashboard() {
  const ym = currentMonth();
  const actual = monthActuals(ym);
  const planned = monthPlanned(ym);
  const nw = netWorth();
  const allocAccounts = state.accounts.filter((a) => !a.is_archived && Number(a.allocation_pct) > 0);
  const goals = state.goals.filter((g) => !g.is_archived);
  return `
  <div class="grid-3">
    <div class="card"><div class="stat"><div class="label">Net worth</div><div class="value">${fmtMoney(nw)}</div>
      <div class="muted">Accounts + tracked assets</div></div></div>
    <div class="card"><div class="stat"><div class="label">${monthLabel(ym)} actual net</div>
      <div class="value ${actual.net >= 0 ? "good" : "bad"}">${fmtMoney(actual.net)}</div>
      <div class="muted">Income ${fmtMoney(actual.income)} &middot; Spent ${fmtMoney(actual.expense)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">${monthLabel(ym)} planned net</div>
      <div class="value">${fmtMoney(planned.net)}</div>
      <div class="muted">Income ${fmtMoney(planned.income)} &middot; Expense ${fmtMoney(planned.expense)}</div></div></div>
  </div>
  <div class="grid-2">
    <div class="card">
      <h2>Allocation mix <small>share of new cash, by account</small></h2>
      ${allocAccounts.length ? `<div class="chart-wrap"><canvas id="allocChart"></canvas></div>` : `<div class="empty-hint">No accounts have an allocation % yet — set one on the Allocation tab.</div>`}
    </div>
    <div class="card">
      <h2>Goals</h2>
      ${goals.length ? goals.map(goalMiniRow).join("") : `<div class="empty-hint">No goals yet — add one in the Goals tab.</div>`}
    </div>
  </div>`;
}
function goalCurrent(g) {
  if (g.linked_account_id) {
    const a = state.accounts.find((a) => a.id === g.linked_account_id);
    return a ? accountEffectiveBalance(a) : 0;
  }
  return Number(g.manual_current_amount) || 0;
}
function goalMiniRow(g) {
  const cur = goalCurrent(g);
  const pct = Math.min(100, (cur / Number(g.target_amount)) * 100 || 0);
  return `<div style="margin-bottom:12px;">
    <div style="display:flex;justify-content:space-between;font-size:13px;"><span>${esc(g.name)}</span><span class="muted">${fmtMoney(cur)} / ${fmtMoney(g.target_amount)}</span></div>
    <div class="progress-bar"><div style="width:${pct}%"></div></div>
  </div>`;
}
function wireDashboard() {
  const allocAccounts = state.accounts.filter((a) => !a.is_archived && Number(a.allocation_pct) > 0);
  if (allocAccounts.length) {
    const ctx = document.getElementById("allocChart");
    state.charts.alloc = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels: allocAccounts.map((a) => a.name),
        datasets: [{ data: allocAccounts.map((a) => Number(a.allocation_pct)), backgroundColor: palette(allocAccounts.length) }],
      },
      options: { plugins: { legend: { position: "bottom", labels: { color: fgColor() } } } },
    });
  }
}
function palette(n) {
  const base = ["#2563eb", "#1a8f5a", "#8b3fd9", "#e0ab4e", "#c6334a", "#0ea5a5", "#64748b"];
  const out = []; for (let i = 0; i < n; i++) out.push(base[i % base.length]); return out;
}
function fgColor() {
  return getComputedStyle(document.body).getPropertyValue("--text") || "#1a1f29";
}

// ───────────────────────────── budget tab ─────────────────────────────

function categoryActual(catId, ym) {
  return state.transactions.filter((t) => t.category_id === catId && t.month === ym).reduce((s, t) => s + t.amount, 0);
}

function renderBudget() {
  const cats = state.categories.filter((c) => !c.is_archived);
  const income = cats.filter((c) => c.kind === "income");
  const expense = cats.filter((c) => c.kind === "expense");
  const taxCtx = buildIncomeTaxCtx();
  const rows = (list, showNecessity) => list.map((c) => {
    const linkedSrc = c.linked_income_source_id ? state.incomeSources.find((s) => s.id === c.linked_income_source_id && !s.is_archived) : null;
    const { amount: planned, approx } = categoryPlannedForMonth(c, state.month, taxCtx);
    const actualRaw = categoryActual(c.id, state.month);
    const actual = c.kind === "expense" ? -actualRaw : actualRaw;
    const variance = c.kind === "expense" ? planned - actual : actual - planned;
    const override = linkedSrc ? null : categoryMonthOverride(c.id, state.month);
    const plannedCell = linkedSrc
      ? `<span title="Linked to income source — edit amount/frequency/deductions in Profile">🔗 ${fmtMoney(planned)}${approx ? " <span class='muted'>(approx)</span>" : ""}</span>`
      : override
      ? `<input class="cell num-input" data-table="budget_month_overrides" data-id="${override.id}" data-field="planned_amount" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${override.planned_amount}" style="width:90px;" />
         <button class="icon-btn" data-del-override="${override.id}" title="Reset to default (${fmtMoney(c.planned_amount)})">↺</button>`
      : `<input class="cell num-input" data-table="budget_categories" data-id="${c.id}" data-field="planned_amount" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${c.planned_amount}" style="width:90px;" />
         <button class="icon-btn" data-add-override="${c.id}" title="Set a different amount just for ${monthLabel(state.month)}">✎</button>`;
    return `<tr>
      <td><input class="cell" data-table="budget_categories" data-id="${c.id}" data-field="name" value="${esc(c.name)}" /></td>
      <td class="num">${plannedCell}</td>
      <td class="num">${fmtMoney(actual)}</td>
      <td class="num ${variance >= 0 ? "good" : "bad"}" style="color:var(--${variance >= 0 ? "good" : "bad"})">${fmtMoney(variance)}</td>
      <td><input class="cell" data-table="budget_categories" data-id="${c.id}" data-field="keywords" data-cast="array" placeholder="match keywords, comma-sep" value="${esc((c.keywords || []).join(", "))}" /></td>
      ${showNecessity ? `<td>${necessityPill(c)}</td>` : ""}
      <td class="row-actions"><button class="icon-btn" data-archive-cat="${c.id}" title="Archive">&#128465;</button></td>
    </tr>`;
  }).join("");
  const expenseSum = (list) => list.reduce((acc, c) => {
    const { amount } = categoryPlannedForMonth(c, state.month, taxCtx);
    acc.planned += amount;
    acc.actual += -categoryActual(c.id, state.month);
    return acc;
  }, { planned: 0, actual: 0 });
  const summaryRow = (label, sum) => `<tr style="font-weight:600;border-top:2px solid var(--border);">
    <td>${label}</td>
    <td class="num">${fmtMoney(sum.planned)}</td>
    <td class="num">${fmtMoney(sum.actual)}</td>
    <td class="num" style="color:var(--${sum.planned - sum.actual >= 0 ? "good" : "bad"})">${fmtMoney(sum.planned - sum.actual)}</td>
    <td></td><td></td><td></td>
  </tr>`;
  const essentialCats = expense.filter((c) => c.is_necessity === true);
  const optionalCats = expense.filter((c) => c.is_necessity === false);
  const untaggedCats = expense.filter((c) => c.is_necessity !== true && c.is_necessity !== false);
  const essentialSum = expenseSum(essentialCats);
  const optionalSum = expenseSum(optionalCats);
  const untaggedSum = expenseSum(untaggedCats);
  const totalSum = { planned: essentialSum.planned + optionalSum.planned + untaggedSum.planned, actual: essentialSum.actual + optionalSum.actual + untaggedSum.actual };
  const expenseSummaryRows = expense.length
    ? summaryRow("Essential subtotal", essentialSum) + summaryRow("Optional subtotal", optionalSum)
      + (untaggedCats.length ? summaryRow("Untagged subtotal", untaggedSum) : "")
      + summaryRow("Total expenses", totalSum)
    : "";
  return `
  <div class="card">
    <div class="toolbar"><h2>Budget — ${monthLabel(state.month)}</h2>${monthPickerHTML("budget")}</div>
    <h2 style="margin-top:8px;">Income</h2>
    <table><thead><tr><th>Category</th><th class="num">Planned</th><th class="num">Actual</th><th class="num">Variance</th><th>Auto-match keywords</th><th></th></tr></thead>
    <tbody>${rows(income) || `<tr><td colspan="6" class="empty-hint">No income categories.</td></tr>`}</tbody></table>
    <div style="display:flex;gap:8px;margin-top:8px;">
      <button class="btn secondary" id="addIncomeCat">+ Add income category</button>
      <button class="btn secondary" id="syncIncomeBtn">🔗 Sync from Income Sources</button>
    </div>
    <p class="muted" style="margin-top:6px;">Synced categories compute their planned amount from each income source's amount, frequency, and next payment date — net of 401k/HSA/other deductions and estimated taxes. "(approx)" means the source has no next-payment date set, so its annual total is just spread evenly across months instead of landing in its real month.</p>
    <h2 style="margin-top:20px;">Expenses</h2>
    <table><thead><tr><th>Category</th><th class="num">Planned</th><th class="num">Actual</th><th class="num">Variance</th><th>Auto-match keywords</th><th>Type</th><th></th></tr></thead>
    <tbody>${rows(expense, true) || `<tr><td colspan="7" class="empty-hint">No expense categories.</td></tr>`}${expenseSummaryRows}</tbody></table>
    <div style="display:flex;gap:8px;margin-top:8px;">
      <button class="btn secondary" id="addExpenseCat">+ Add expense category</button>
      <button class="btn secondary" id="openBudgetWizard">📋 Budget Wizard</button>
    </div>
    <p class="muted" style="margin-top:6px;">The number shown is the default, used for every month. Click ✎ to set a different amount just for ${monthLabel(state.month)} (e.g. a bigger Travel budget for a trip month) without changing any other month — ↺ resets it back to the default.</p>
  </div>
  <div class="card">
    <h2>Planned vs. actual</h2>
    <div class="chart-wrap"><canvas id="budgetChart"></canvas></div>
  </div>
  ${state.budgetWizardOpen ? renderBudgetWizard() : ""}`;
}
function necessityPill(c) {
  const label = c.is_necessity === true ? "Essential" : c.is_necessity === false ? "Optional" : "Tag it";
  const style = c.is_necessity === true ? "background:var(--good-bg);color:var(--good);"
    : c.is_necessity === false ? "background:var(--surface-2);color:var(--text-dim);"
    : "background:var(--accent-dim);color:var(--accent);";
  return `<button type="button" class="pill" data-toggle-necessity="${c.id}" style="cursor:pointer;border:none;${style}">${label}</button>`;
}
const BUDGET_ESSENTIALS = ["Rent/Mortgage", "Utilities", "Groceries", "Health Insurance", "Auto Insurance", "Phone", "Internet", "Transportation/Gas", "Debt Minimum Payments", "Childcare", "Medical/Prescriptions"];
const BUDGET_OPTIONALS = ["Dining Out", "Entertainment", "Subscriptions", "Shopping/Clothing", "Travel", "Hobbies", "Gym/Fitness", "Gifts", "Personal Care"];
function renderBudgetWizard() {
  const essentialRows = BUDGET_ESSENTIALS.map((name, i) => `
    <div class="map-row" style="grid-template-columns:1fr 110px;">
      <label>${name}</label>
      <input type="text" inputmode="decimal" id="wiz_ess_${i}" placeholder="0.00" />
    </div>`).join("");
  const optionalRows = BUDGET_OPTIONALS.map((name, i) => `
    <div class="map-row" style="grid-template-columns:24px 1fr 110px;">
      <input type="checkbox" id="wiz_opt_chk_${i}" />
      <label>${name}</label>
      <input type="text" inputmode="decimal" id="wiz_opt_${i}" placeholder="0.00" />
    </div>`).join("");
  return `
  <div id="budgetWizardOverlay" style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100;display:flex;align-items:center;justify-content:center;padding:20px;">
    <div class="card" style="max-width:560px;width:100%;max-height:85vh;overflow-y:auto;">
      <h2>Budget setup wizard <small>fill in whatever applies — leave the rest blank</small></h2>
      <h2 style="margin-top:14px;">Essentials</h2>
      ${essentialRows}
      <h2 style="margin-top:18px;">Optional <small>check the ones to include</small></h2>
      ${optionalRows}
      <div style="display:flex;gap:8px;margin-top:18px;">
        <button class="btn" id="wizSaveBtn">Add selected categories</button>
        <button class="btn secondary" id="wizCancelBtn">Cancel</button>
      </div>
    </div>
  </div>`;
}
async function syncIncomeToBudget() {
  const activeSources = state.incomeSources.filter((s) => !s.is_archived);
  for (const src of activeSources) {
    const existing = state.categories.find((c) => c.linked_income_source_id === src.id);
    if (existing) {
      if (existing.name !== src.name) {
        if (await updateRow("budget_categories", existing.id, { name: src.name })) existing.name = src.name;
      }
    } else {
      const keywords = src.name.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
      const r = await insertRow("budget_categories", {
        name: src.name, kind: "income", planned_amount: 0, keywords,
        linked_income_source_id: src.id, sort_order: state.categories.length,
      });
      if (r) state.categories.push(r);
    }
  }
  toast(`Synced ${activeSources.length} income source(s) to budget categories.`);
  renderTab();
}
function wireBudget() {
  wireMonthPicker("budget");
  document.getElementById("addIncomeCat").onclick = async () => {
    const r = await insertRow("budget_categories", { name: "New income", kind: "income", planned_amount: 0, sort_order: state.categories.length });
    if (r) { state.categories.push(r); renderTab(); }
  };
  document.getElementById("syncIncomeBtn").onclick = syncIncomeToBudget;
  document.getElementById("addExpenseCat").onclick = async () => {
    const r = await insertRow("budget_categories", { name: "New expense", kind: "expense", planned_amount: 0, sort_order: state.categories.length });
    if (r) { state.categories.push(r); renderTab(); }
  };
  document.querySelectorAll("[data-archive-cat]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.archiveCat;
    if (await updateRow("budget_categories", id, { is_archived: true })) {
      const c = state.categories.find((x) => x.id === id); if (c) c.is_archived = true;
      renderTab();
    }
  });
  document.querySelectorAll("[data-toggle-necessity]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.toggleNecessity;
    const c = state.categories.find((x) => x.id === id);
    if (!c) return;
    const next = c.is_necessity === true ? false : c.is_necessity === false ? null : true;
    if (await updateRow("budget_categories", id, { is_necessity: next })) { c.is_necessity = next; renderTab(); }
  });
  document.querySelectorAll("[data-add-override]").forEach((b) => b.onclick = async () => {
    const categoryId = b.dataset.addOverride;
    const c = state.categories.find((x) => x.id === categoryId);
    if (!c) return;
    const r = await insertRow("budget_month_overrides", { category_id: categoryId, month: state.month, planned_amount: Number(c.planned_amount) || 0 });
    if (r) { state.budgetMonthOverrides.push(r); renderTab(); }
  });
  document.querySelectorAll("[data-del-override]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.delOverride;
    if (await deleteRow("budget_month_overrides", id)) {
      state.budgetMonthOverrides = state.budgetMonthOverrides.filter((o) => o.id !== id);
      renderTab();
    }
  });
  document.getElementById("openBudgetWizard").onclick = () => { state.budgetWizardOpen = true; renderTab(); };
  if (state.budgetWizardOpen) {
    document.getElementById("wizCancelBtn").onclick = () => { state.budgetWizardOpen = false; renderTab(); };
    document.getElementById("wizSaveBtn").onclick = async () => {
      const wanted = [];
      BUDGET_ESSENTIALS.forEach((name) => {
        const val = parseFloat(document.getElementById(`wiz_ess_${BUDGET_ESSENTIALS.indexOf(name)}`).value) || 0;
        if (val > 0) wanted.push({ name, planned_amount: val, is_necessity: true });
      });
      BUDGET_OPTIONALS.forEach((name) => {
        const i = BUDGET_OPTIONALS.indexOf(name);
        const checked = document.getElementById(`wiz_opt_chk_${i}`).checked;
        const val = parseFloat(document.getElementById(`wiz_opt_${i}`).value) || 0;
        if (checked && val > 0) wanted.push({ name, planned_amount: val, is_necessity: false });
      });
      if (!wanted.length) { toast("Nothing to add — fill in at least one amount.", true); return; }
      const existingByName = new Map(
        state.categories.filter((c) => c.kind === "expense" && !c.is_archived).map((c) => [c.name.trim().toLowerCase(), c])
      );
      const toInsert = [];
      const toUpdate = [];
      for (const w of wanted) {
        const existing = existingByName.get(w.name.trim().toLowerCase());
        if (existing) toUpdate.push({ existing, w });
        else toInsert.push({ name: w.name, kind: "expense", planned_amount: w.planned_amount, is_necessity: w.is_necessity, sort_order: state.categories.length + toInsert.length });
      }
      for (const { existing, w } of toUpdate) {
        if (await updateRow("budget_categories", existing.id, { planned_amount: w.planned_amount, is_necessity: w.is_necessity })) {
          existing.planned_amount = w.planned_amount;
          existing.is_necessity = w.is_necessity;
          // keep the on-screen row's own input in sync so the renderTab() below
          // doesn't have harvestPendingEdits read its stale old value and
          // overwrite the update we just made back in state.
          const input = document.querySelector(`input[data-table="budget_categories"][data-id="${existing.id}"][data-field="planned_amount"]`);
          if (input) input.value = w.planned_amount;
        }
      }
      for (const row of toInsert) {
        const r = await insertRow("budget_categories", row);
        if (r) state.categories.push(r);
      }
      state.budgetWizardOpen = false;
      const parts = [];
      if (toInsert.length) parts.push(`added ${toInsert.length}`);
      if (toUpdate.length) parts.push(`updated ${toUpdate.length}`);
      toast(`Budget wizard: ${parts.join(", ")}.`);
      renderTab();
    };
  }
  wireAutosave();
  const cats = state.categories.filter((c) => !c.is_archived);
  const taxCtx = buildIncomeTaxCtx();
  const ctx = document.getElementById("budgetChart");
  state.charts.budget = new Chart(ctx, {
    type: "bar",
    data: {
      labels: cats.map((c) => c.name),
      datasets: [
        { label: "Planned", data: cats.map((c) => categoryPlannedForMonth(c, state.month, taxCtx).amount), backgroundColor: "#64748b" },
        { label: "Actual", data: cats.map((c) => { const raw = categoryActual(c.id, state.month); return Math.abs(raw); }), backgroundColor: "#2563eb" },
      ],
    },
    options: { scales: { x: { ticks: { color: fgColor() } }, y: { ticks: { color: fgColor() } } }, plugins: { legend: { labels: { color: fgColor() } } } },
  });
}

// ───────────────────────────── shared autosave for .cell inputs ─────────────────────────────

const AUTOSAVE_DEBOUNCE_MS = 700;
const pendingAutosaveTimers = new WeakMap();
// Re-render after an autosave without yanking focus/cursor away from whatever the
// user is still typing in (autosave can fire while a field is still focused).
function renderTabPreservingFocus() {
  const active = document.activeElement;
  let restore = null;
  if (active && active.dataset && active.dataset.table) {
    restore = { table: active.dataset.table, id: active.dataset.id, field: active.dataset.field, start: active.selectionStart, end: active.selectionEnd };
  }
  renderTab();
  if (restore) {
    const el = document.querySelector(`[data-table="${restore.table}"][data-id="${restore.id}"][data-field="${restore.field}"]`);
    if (el) {
      el.focus();
      if (typeof el.setSelectionRange === "function" && restore.start != null) {
        try { el.setSelectionRange(restore.start, restore.end); } catch {}
      }
    }
  }
}
function wireAutosave() {
  document.querySelectorAll("input.cell[data-table], select.cell[data-table], textarea.cell[data-table]").forEach((input) => {
    const commit = async () => {
      const { table, id, field, cast } = input.dataset;
      let value = input.type === "checkbox" ? input.checked : input.value;
      if (cast === "number") value = parseFloat(value) || 0;
      if (cast === "array") value = String(value).split(",").map((s) => s.trim()).filter(Boolean);
      if (cast === "nullable") value = value || null;
      const ok = await updateRow(table, id, { [field]: value });
      if (ok) {
        const list = { budget_categories: state.categories, accounts: state.accounts, goals: state.goals, income_sources: state.incomeSources, subscriptions: state.subscriptions, assets: state.assets, k401_entries: state.k401Entries, budget_month_overrides: state.budgetMonthOverrides }[table];
        const row = list && list.find((r) => r.id === id);
        if (row) row[field] = value;
        toast("Saved");
        renderTabPreservingFocus();
      }
    };
    const continuousTyping = input.tagName === "TEXTAREA" || (input.tagName === "INPUT" && ["text", "number", "date"].includes(input.type));
    if (continuousTyping) {
      input.oninput = () => {
        clearTimeout(pendingAutosaveTimers.get(input));
        pendingAutosaveTimers.set(input, setTimeout(commit, AUTOSAVE_DEBOUNCE_MS));
      };
      input.onchange = () => { clearTimeout(pendingAutosaveTimers.get(input)); commit(); };
    } else {
      input.onchange = commit;
    }
  });
}

// ───────────────────────────── accounts & allocation tab ─────────────────────────────

function k401DetailRow(a) {
  const p = state.profile || {};
  const linked = state.incomeSources.filter((s) => !s.is_archived && s.k401_account_id === a.id);
  const monthlyContrib = k401MonthlyContribution(a.id);
  const projected = accountEffectiveBalance(a);
  const entries = state.k401Entries.filter((e) => e.account_id === a.id).slice(0, 10);
  const linkedRows = linked.map((s) => {
    const monthly = k401SourceMonthlyContribution(s, p);
    const match = k401SourceAnnualMatch(s, p) / 12;
    return `<div class="muted">${esc(s.name)}: ${fmtMoney(Number(s.deduction_401k || 0))}/paycheck &middot; ≈${fmtMoney(monthly)}/mo total${match > 0 ? ` (incl. ${fmtMoney(match)}/mo employer match)` : ""}</div>`;
  }).join("") || `<div class="empty-hint">No income sources feed this account yet — set "401k account" in the Income tab's ▸ deduction detail for each paycheck that contributes here.</div>`;
  const entryRows = entries.map((e) => `<tr>
    <td><input class="cell" data-table="k401_entries" data-id="${e.id}" data-field="entry_date" type="date" value="${e.entry_date}" /></td>
    <td><select class="cell" data-table="k401_entries" data-id="${e.id}" data-field="kind">
      ${Object.entries(K401_ENTRY_KINDS).map(([k, v]) => `<option value="${k}" ${e.kind === k ? "selected" : ""}>${v}</option>`).join("")}
    </select></td>
    <td class="num"><input class="cell num-input" data-table="k401_entries" data-id="${e.id}" data-field="amount" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${e.amount}" style="width:100px;" /></td>
    <td><input class="cell" data-table="k401_entries" data-id="${e.id}" data-field="notes" value="${esc(e.notes || "")}" /></td>
    <td><button class="icon-btn" data-del-k401entry="${e.id}" title="Delete">&#128465;</button></td>
  </tr>`).join("");
  return `<tr class="income-detail"><td></td><td colspan="8">
    <div style="padding:8px 0;">
      <div style="display:flex;gap:24px;flex-wrap:wrap;">
        <div>
          <label class="muted" style="display:block;">Last statement balance</label>
          <input class="cell num-input" data-table="accounts" data-id="${a.id}" data-field="last_reconciled_balance" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${a.last_reconciled_balance ?? ""}" placeholder="—" style="width:130px;" />
        </div>
        <div>
          <label class="muted" style="display:block;">as of</label>
          <input class="cell" data-table="accounts" data-id="${a.id}" data-field="last_reconciled_date" type="date" value="${a.last_reconciled_date || ""}" />
        </div>
        <div>
          <label class="muted" style="display:block;">Projected balance today</label>
          <div style="padding-top:6px;"><strong>${fmtMoney(projected)}</strong> <span class="muted">(≈${fmtMoney(monthlyContrib)}/mo contributions+match, no market return modeled)</span></div>
        </div>
      </div>
      <div style="margin-top:10px;"><label class="muted" style="display:block;">Fed by</label>${linkedRows}</div>
      <div style="margin-top:12px;">
        <label class="muted" style="display:block;">Statement entries <span style="font-weight:normal;">(for your own audit trail — hand me a statement and I'll log these, or add them yourself)</span></label>
        <table style="margin-top:4px;"><thead><tr><th>Date</th><th>Kind</th><th class="num">Amount</th><th>Notes</th><th></th></tr></thead>
        <tbody>${entryRows || `<tr><td colspan="5" class="empty-hint">No entries logged yet.</td></tr>`}</tbody></table>
        <button type="button" class="btn secondary" data-add-k401entry="${a.id}" style="margin-top:6px;">+ Log entry</button>
      </div>
    </div>
  </td></tr>`;
}
const K401_ENTRY_KINDS = {
  employee_contribution: "Employee contribution", employer_match: "Employer match",
  gain_loss: "Gain/loss", fee: "Fee", dividend: "Dividend", other: "Other",
};
function renderAccounts() {
  const accs = state.accounts.filter((a) => !a.is_archived);
  const projectedBalances = projectAccountBalances(1).timeline[1]?.balances || {};
  const rows = accs.map((a) => {
    const is401k = a.type === "401k";
    const expanded = is401k && state.expandedAccounts.has(a.id);
    const balanceCell = is401k
      ? `<span title="Last statement balance, projected forward by contributions + match — click ▸ to reconcile">≈ ${fmtMoney(accountEffectiveBalance(a))}</span>`
      : `<input class="cell num-input" data-table="accounts" data-id="${a.id}" data-field="balance" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${a.balance}" />`;
    return `<tr>
    <td><input class="cell" data-table="accounts" data-id="${a.id}" data-field="name" value="${esc(a.name)}" /></td>
    <td><select class="cell" data-table="accounts" data-id="${a.id}" data-field="type">
      ${["checking", "savings", "investment", "debt", "401k", "other"].map((t) => `<option value="${t}" ${a.type === t ? "selected" : ""}>${t}</option>`).join("")}
    </select></td>
    <td><input class="cell" data-table="accounts" data-id="${a.id}" data-field="institution" value="${esc(a.institution || "")}" /></td>
    <td class="num">${balanceCell}</td>
    <td class="num muted" title="One month out, assuming linked income/expenses and your current allocation rules on the Allocation tab">${fmtMoney((projectedBalances[a.id]) ?? accountEffectiveBalance(a))}</td>
    <td style="text-align:center;">${a.is_primary
      ? `<span title="Projections assume expenses are paid from this account">★ Primary</span>`
      : `<button type="button" class="btn secondary" data-set-primary="${a.id}">Set primary</button>`}</td>
    <td class="row-actions">
      ${is401k ? `<button class="icon-btn" data-toggle-acc="${a.id}" title="Reconcile / linked income">${expanded ? "▾" : "▸"}</button>` : ""}
      <button class="icon-btn" data-archive-acc="${a.id}" title="Archive">&#128465;</button>
    </td>
  </tr>${expanded ? k401DetailRow(a) : ""}`;
  }).join("");

  return `
  <div class="card">
    <h2>Accounts <small>mark one "Primary" — the Projections tab assumes budgeted expenses are paid from it. A 401k account's balance is projected from linked income sources — click ▸ to reconcile against a real statement. Set Alloc %/Fixed $/Priority and run allocations on the Allocation tab.</small></h2>
    <table><thead><tr><th>Name</th><th>Type</th><th>Institution</th><th class="num">Balance</th><th class="num">Projected (next month)</th><th>Primary</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="7" class="empty-hint">No accounts yet.</td></tr>`}</tbody></table>
    <button class="btn secondary" id="addAccount" style="margin-top:8px;">+ Add account</button>
  </div>`;
}

function computeAllocation(amount) {
  let remaining = amount;
  const breakdown = {};
  const fixedAccs = state.accounts.filter((a) => !a.is_archived && Number(a.allocation_fixed) > 0)
    .sort((a, b) => a.allocation_priority - b.allocation_priority);
  for (const a of fixedAccs) {
    if (remaining <= 0) break;
    const fill = Math.min(Number(a.allocation_fixed), remaining);
    breakdown[a.id] = (breakdown[a.id] || 0) + fill;
    remaining -= fill;
  }
  const pctAccs = state.accounts.filter((a) => !a.is_archived && Number(a.allocation_pct) > 0);
  const totalPct = pctAccs.reduce((s, a) => s + Number(a.allocation_pct), 0);
  if (remaining > 0 && totalPct > 0) {
    for (const a of pctAccs) {
      const share = remaining * (Number(a.allocation_pct) / totalPct);
      breakdown[a.id] = (breakdown[a.id] || 0) + share;
    }
    remaining = 0;
  }
  return { breakdown, unallocated: remaining };
}
async function applyAllocationRun(amount, month, breakdown) {
  for (const [id, amt] of Object.entries(breakdown)) {
    const a = state.accounts.find((x) => x.id === id);
    if (!a) continue;
    const newBalance = Number(a.balance) + amt;
    await updateRow("accounts", id, { balance: newBalance });
    a.balance = newBalance;
    // keep the on-screen input (if any) in sync so the renderTab() the caller
    // is about to do doesn't have harvestPendingEdits read its stale old value
    // and overwrite the update we just made back in state.
    const input = document.querySelector(`input[data-table="accounts"][data-id="${id}"][data-field="balance"]`);
    if (input) input.value = newBalance;
  }
  const rec = await insertRow("allocations", { month, total_allocated: amount, breakdown });
  if (rec) state.allocations.unshift(rec);
  toast("Allocation applied.");
}
// Shared by the Allocation tab: per-account Alloc %/Fixed $/Priority rules, the
// "Allocate leftover cash" preview/apply flow, and allocation history. Lives here
// (not Accounts) so configuring the rules and running them sits next to the Sankey
// that visualizes what they'll do.
function allocationRulesAndRunCardHTML() {
  const accs = state.accounts.filter((a) => !a.is_archived);
  const ruleRows = accs.map((a) => `<tr>
    <td>${esc(a.name)}</td>
    <td class="num"><span style="white-space:nowrap;display:inline-flex;align-items:center;gap:3px;"><input class="cell num-input" data-table="accounts" data-id="${a.id}" data-field="allocation_pct" data-cast="number" type="text" inputmode="decimal" step="0.1" value="${a.allocation_pct}" style="width:60px" />%</span></td>
    <td class="num"><input class="cell num-input" data-table="accounts" data-id="${a.id}" data-field="allocation_fixed" data-cast="number" type="text" inputmode="decimal" step="0.01" placeholder="—" value="${a.allocation_fixed ?? ""}" /></td>
    <td class="num"><input class="cell num-input" data-table="accounts" data-id="${a.id}" data-field="allocation_priority" data-cast="number" type="text" inputmode="decimal" step="1" value="${a.allocation_priority}" style="width:50px" /></td>
  </tr>`).join("");

  const allocHistory = state.allocations.slice(0, 8).map((al) => `<tr>
    <td>${monthLabel(al.month)}</td><td class="num">${fmtMoney(al.total_allocated)}</td>
    <td>${Object.entries(al.breakdown || {}).map(([id, amt]) => {
      const acc = state.accounts.find((a) => a.id === id);
      return `${acc ? esc(acc.name) : "?"}: ${fmtMoney(amt)}`;
    }).join(", ")}</td>
  </tr>`).join("");

  const allocMonthActual = monthActuals(state.month);
  const allocMonthPlanned = monthPlanned(state.month);

  return `
  <div class="card">
    <h2>Allocation rules <small>Alloc % splits leftover cash across accounts; Fixed $ fills first, in priority order (lowest first)</small></h2>
    <table><thead><tr><th>Account</th><th class="num">Alloc %</th><th class="num">Fixed $ first</th><th class="num">Priority</th></tr></thead>
    <tbody>${ruleRows || `<tr><td colspan="4" class="empty-hint">No accounts yet — add one on the Accounts tab.</td></tr>`}</tbody></table>
  </div>
  <div class="card">
    <h2>Allocate leftover cash</h2>
    <p class="muted">${monthLabel(state.month)} planned (zero-based): income ${fmtMoney(allocMonthPlanned.income)} &minus; budgeted ${fmtMoney(allocMonthPlanned.expense)} = <strong>${fmtMoney(allocMonthPlanned.net)}</strong> to plan for &middot; actual so far: income ${fmtMoney(allocMonthActual.income)} &minus; spent ${fmtMoney(allocMonthActual.expense)} = <strong>${fmtMoney(allocMonthActual.net)}</strong> left over</p>
    <div style="display:flex;gap:10px;align-items:end;flex-wrap:wrap;">
      <div><label class="muted">Amount to allocate</label><br/><input type="text" inputmode="decimal" id="allocAmount" step="0.01" placeholder="0.00" /></div>
      <div><label class="muted">Month</label><br/><input type="text" id="allocMonth" value="${state.month}" style="width:100px" /></div>
      <button class="btn secondary" id="usePlannedLeftoverBtn" title="Start-of-month: fill with this month's budgeted income minus budgeted expenses, so you know where every dollar should go before it arrives">Use planned leftover (${fmtMoney(allocMonthPlanned.net)})</button>
      <button class="btn secondary" id="useActualLeftoverBtn" title="End-of-month: fill with this month's real income minus real spending, after reconciling">Use actual leftover (${fmtMoney(allocMonthActual.net)})</button>
      <button class="btn secondary" id="previewAllocBtn">Preview</button>
    </div>
    <p class="muted" style="margin-top:4px;">Planned = your zero-based target for the start of the month — use it to decide where paycheck dollars should go. Actual = what really happened — use it at month-end on Reconcile, once transactions are imported, before you click "Confirm &amp; apply" (that updates balances here, it doesn't move real money at your bank).</p>
    <div id="allocPreview"></div>
  </div>
  <div class="card">
    <h2>Allocation history</h2>
    <table><thead><tr><th>Month</th><th class="num">Total</th><th>Breakdown</th></tr></thead>
    <tbody>${allocHistory || `<tr><td colspan="3" class="empty-hint">No allocations recorded yet.</td></tr>`}</tbody></table>
  </div>`;
}
function wireAllocationRulesAndRunCard() {
  wireAutosave();
  document.getElementById("usePlannedLeftoverBtn").onclick = () => {
    const month = document.getElementById("allocMonth").value.trim() || state.month;
    document.getElementById("allocAmount").value = monthPlanned(month).net.toFixed(2);
  };
  document.getElementById("useActualLeftoverBtn").onclick = () => {
    const month = document.getElementById("allocMonth").value.trim() || state.month;
    document.getElementById("allocAmount").value = monthActuals(month).net.toFixed(2);
  };
  document.getElementById("previewAllocBtn").onclick = () => {
    const amount = parseFloat(document.getElementById("allocAmount").value) || 0;
    const month = document.getElementById("allocMonth").value.trim() || state.month;
    if (amount <= 0) { toast("Enter an amount greater than 0.", true); return; }
    const { breakdown, unallocated } = computeAllocation(amount);
    const rows = Object.entries(breakdown).map(([id, amt]) => {
      const a = state.accounts.find((x) => x.id === id);
      return `<tr><td>${a ? esc(a.name) : "?"}</td><td class="num">${fmtMoney(amt)}</td><td class="num">${fmtMoney((a ? Number(a.balance) : 0) + amt)}</td></tr>`;
    }).join("");
    document.getElementById("allocPreview").innerHTML = `
      <table style="margin-top:12px;"><thead><tr><th>Account</th><th class="num">Receives</th><th class="num">New balance</th></tr></thead>
      <tbody>${rows}</tbody></table>
      ${unallocated > 0.01 ? `<p class="muted">${fmtMoney(unallocated)} left unallocated — no account has an allocation % set to absorb it.</p>` : ""}
      <button class="btn" id="confirmAllocBtn" style="margin-top:10px;">Confirm &amp; apply</button>`;
    document.getElementById("confirmAllocBtn").onclick = async () => {
      await applyAllocationRun(amount, month, breakdown);
      renderTab();
    };
  };
}

function wireAccounts() {
  document.getElementById("addAccount").onclick = async () => {
    const r = await insertRow("accounts", { name: "New account", type: "savings", balance: 0, sort_order: state.accounts.length });
    if (r) { state.accounts.push(r); renderTab(); }
  };
  document.querySelectorAll("[data-archive-acc]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.archiveAcc;
    if (await updateRow("accounts", id, { is_archived: true })) {
      const a = state.accounts.find((x) => x.id === id); if (a) a.is_archived = true;
      renderTab();
    }
  });
  document.querySelectorAll("[data-set-primary]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.setPrimary;
    for (const a of state.accounts) {
      if (a.is_primary && a.id !== id) { await updateRow("accounts", a.id, { is_primary: false }); a.is_primary = false; }
    }
    if (await updateRow("accounts", id, { is_primary: true })) {
      const a = state.accounts.find((x) => x.id === id); if (a) a.is_primary = true;
    }
    renderTab();
  });
  document.querySelectorAll("[data-toggle-acc]").forEach((b) => b.onclick = () => {
    const id = b.dataset.toggleAcc;
    if (state.expandedAccounts.has(id)) state.expandedAccounts.delete(id); else state.expandedAccounts.add(id);
    renderTab();
  });
  document.querySelectorAll("[data-add-k401entry]").forEach((b) => b.onclick = async () => {
    const accountId = b.dataset.addK401entry;
    const r = await insertRow("k401_entries", { account_id: accountId, entry_date: todayISO(), kind: "employee_contribution", amount: 0 });
    if (r) { state.k401Entries.unshift(r); renderTab(); }
  });
  document.querySelectorAll("[data-del-k401entry]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.delK401entry;
    if (await deleteRow("k401_entries", id)) { state.k401Entries = state.k401Entries.filter((e) => e.id !== id); renderTab(); }
  });
  wireAutosave();
}

// ───────────────────────────── reconcile tab ─────────────────────────────

function reconcileSuggestions(ym) {
  const taxCtx = buildIncomeTaxCtx();
  const out = [];
  for (const c of state.categories.filter((c) => !c.is_archived && c.kind === "expense" && !c.linked_income_source_id)) {
    const { amount: planned } = categoryPlannedForMonth(c, ym, taxCtx);
    const actual = -categoryActual(c.id, ym);
    if (planned <= 0 && actual <= 0) continue;
    const over = actual - planned;
    if (planned > 0 && over > Math.max(50, planned * 0.2)) {
      out.push({ bad: true, text: `${c.name} ran ${fmtMoney(over)} over its ${fmtMoney(planned)} budget this month.` });
    } else if (planned > 0 && -over > Math.max(50, planned * 0.2)) {
      out.push({ bad: false, text: `${c.name} came in ${fmtMoney(-over)} under budget this month.` });
    }
  }
  return out;
}
function renderReconcile() {
  const monthTxns = state.transactions.filter((t) => t.month === state.month).sort((a, b) => (a.txn_date < b.txn_date ? 1 : -1));
  const totalIn = monthTxns.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const totalOut = monthTxns.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0);

  const statementAccounts = state.accounts.filter((a) => !a.is_archived).sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
  const balanceRows = statementAccounts.map((a) => `<tr>
    <td>${esc(a.name)} <span class="muted">(${esc(a.type)})</span></td>
    ${a.type === "401k" ? `
      <td><input class="cell num-input" data-table="accounts" data-id="${a.id}" data-field="last_reconciled_balance" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${a.last_reconciled_balance ?? ""}" placeholder="statement ending balance" /></td>
      <td><input class="cell" data-table="accounts" data-id="${a.id}" data-field="last_reconciled_date" type="date" value="${a.last_reconciled_date || ""}" /></td>
      <td class="num muted">${fmtMoney(accountEffectiveBalance(a))} today</td>
    ` : `
      <td><input class="cell num-input" data-table="accounts" data-id="${a.id}" data-field="balance" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${a.balance}" /></td>
      <td class="muted">as of today</td>
      <td></td>
    `}
  </tr>`).join("");

  const planned = monthPlanned(state.month);
  const actual = monthActuals(state.month);
  const suggestions = reconcileSuggestions(state.month);
  const { breakdown, unallocated } = computeAllocation(Math.max(0, actual.net));
  const breakdownRows = Object.entries(breakdown).map(([id, amt]) => {
    const a = state.accounts.find((x) => x.id === id);
    return `<tr><td>${a ? esc(a.name) : "?"}</td><td class="num">${fmtMoney(amt)}</td><td class="num">${fmtMoney((a ? Number(a.balance) : 0) + amt)}</td></tr>`;
  }).join("");

  return `
  <div class="card">
    <div class="toolbar"><h2>Reconcile — ${monthLabel(state.month)}</h2>${monthPickerHTML("recon")}</div>
    <p class="muted">Work through this each month-end: import transactions for every bank/card, update any statement-only balances (401k, brokerage), then check the true-up below.</p>
  </div>
  <div class="card">
    <h2>1. Import bank/card CSV</h2>
    <p class="muted">Export a transaction CSV from your bank and paste it below, or choose the file. Nothing is saved until you review and click "Commit".</p>
    <input type="file" id="csvFile" accept=".csv,text/csv" />
    <textarea id="csvText" rows="6" style="width:100%;margin-top:8px;" placeholder="Date,Description,Amount&#10;2026-11-01,Paycheck,2500.00&#10;2026-11-02,Grocery Store,-84.12"></textarea>
    <div style="margin-top:8px;"><button class="btn" id="parseCsvBtn">Parse</button></div>
    <div id="importArea"></div>
  </div>
  <div class="card">
    <h2>Transactions — ${monthLabel(state.month)} <small>${fmtMoney(totalIn)} in &middot; ${fmtMoney(totalOut)} out</small></h2>
    <table><thead><tr><th>Date</th><th>Description</th><th>Category</th><th class="num">Amount</th><th></th></tr></thead>
    <tbody>${monthTxns.map(txnRow).join("") || `<tr><td colspan="5" class="empty-hint">No transactions imported for this month yet.</td></tr>`}</tbody></table>
  </div>
  <div class="card">
    <h2>2. Update statement-only balances <small>401k (last statement balance + date, projected forward automatically), brokerage/other (just type the new balance)</small></h2>
    <table><thead><tr><th>Account</th><th>Statement balance</th><th>As of</th><th></th></tr></thead>
    <tbody>${balanceRows || `<tr><td colspan="4" class="empty-hint">No accounts yet.</td></tr>`}</tbody></table>
  </div>
  <div class="card">
    <h2>3. Month-end true-up</h2>
    <div class="grid-3">
      <div class="stat"><div class="label">Planned net</div><div class="value">${fmtMoney(planned.net)}</div></div>
      <div class="stat"><div class="label">Actual net</div><div class="value ${actual.net >= 0 ? "good" : "bad"}">${fmtMoney(actual.net)}</div></div>
      <div class="stat"><div class="label">Variance</div><div class="value" style="color:var(--${actual.net - planned.net >= 0 ? "good" : "bad"})">${fmtMoney(actual.net - planned.net)}</div></div>
    </div>
    ${suggestions.length ? `<ul style="margin-top:12px;">${suggestions.map((s) => `<li style="color:var(--${s.bad ? "bad" : "good"})">${s.text}</li>`).join("")}</ul>` : `<p class="muted" style="margin-top:12px;">No notable variances this month.</p>`}
    <h3 style="margin-top:16px;">Suggested reallocation of ${fmtMoney(Math.max(0, actual.net))} actual leftover cash</h3>
    ${actual.net > 0.01 ? `
    <table style="margin-top:8px;"><thead><tr><th>Account</th><th class="num">Would receive</th><th class="num">New balance</th></tr></thead><tbody>${breakdownRows || `<tr><td colspan="3" class="empty-hint">No account has an allocation % or fixed $ set — set one on the Allocation tab.</td></tr>`}</tbody></table>
    ${unallocated > 0.01 ? `<p class="muted">${fmtMoney(unallocated)} would be left unallocated.</p>` : ""}
    ${Object.keys(breakdown).length ? `<button class="btn" id="applyTrueUpBtn" style="margin-top:10px;">Apply this allocation for ${monthLabel(state.month)}</button>` : ""}
    ` : `<p class="muted">No positive leftover to allocate this month.</p>`}
  </div>`;
}
function txnRow(t) {
  const cat = state.categories.find((c) => c.id === t.category_id);
  return `<tr>
    <td>${t.txn_date}</td><td>${esc(t.description)}</td>
    <td><select class="cell" data-table="transactions" data-id="${t.id}" data-field="category_id">
      <option value="">(uncategorized)</option>
      ${state.categories.filter((c) => !c.is_archived).map((c) => `<option value="${c.id}" ${c.id === t.category_id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
    </select></td>
    <td class="num" style="color:${t.amount < 0 ? "var(--bad)" : "var(--good)"}">${fmtMoney(t.amount)}</td>
    <td><button class="icon-btn" data-del-txn="${t.id}">&#128465;</button></td>
  </tr>`;
}
function wireReconcile() {
  wireMonthPicker("recon");
  document.getElementById("csvFile").onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { document.getElementById("csvText").value = reader.result; };
    reader.readAsText(f);
  };
  document.getElementById("parseCsvBtn").onclick = () => {
    const text = document.getElementById("csvText").value;
    const rows = parseCSV(text);
    if (rows.length < 2) { toast("Paste a CSV with a header row and at least one data row.", true); return; }
    const headers = rows[0];
    state.importPreview = { headers, mapping: guessMapping(headers), dataRows: rows.slice(1), accountId: "", include: rows.slice(1).map(() => true), overrideCat: {} };
    renderImportArea();
  };
  wireAutosave();
  wireAutosaveTxn();
  document.querySelectorAll("[data-del-txn]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.delTxn;
    if (await deleteRow("transactions", id)) { state.transactions = state.transactions.filter((t) => t.id !== id); renderTab(); }
  });
  const applyBtn = document.getElementById("applyTrueUpBtn");
  if (applyBtn) applyBtn.onclick = async () => {
    const actual = monthActuals(state.month);
    const { breakdown } = computeAllocation(Math.max(0, actual.net));
    await applyAllocationRun(Math.max(0, actual.net), state.month, breakdown);
    renderTab();
  };
}
function wireAutosaveTxn() {
  document.querySelectorAll("select.cell[data-table='transactions']").forEach((sel) => {
    sel.onchange = async () => {
      const id = sel.dataset.id;
      const value = sel.value || null;
      if (await updateRow("transactions", id, { category_id: value })) {
        const t = state.transactions.find((x) => x.id === id); if (t) t.category_id = value;
      }
    };
  });
}
function normalizeAmount(cols, mapping) {
  const get = (key) => { const idx = mapping.indexOf(key); return idx > -1 ? cols[idx] : ""; };
  if (mapping.includes("amount")) return parseMoneyStr(get("amount"));
  const debit = parseMoneyStr(get("debit"));
  const credit = parseMoneyStr(get("credit"));
  return credit - Math.abs(debit);
}
function renderImportArea() {
  const p = state.importPreview;
  const area = document.getElementById("importArea");
  const mapOptions = ["ignore", "date", "description", "amount", "debit", "credit"];
  const mapRows = p.headers.map((h, i) => `<div class="map-row">
    <span class="muted">${esc(h)}</span>
    <select data-map-idx="${i}">${mapOptions.map((o) => `<option value="${o}" ${p.mapping[i] === o ? "selected" : ""}>${o}</option>`).join("")}</select>
  </div>`).join("");

  const previewRows = p.dataRows.map((cols, i) => {
    const dateIdx = p.mapping.indexOf("date");
    const descIdx = p.mapping.indexOf("description");
    const date = dateIdx > -1 ? cols[dateIdx] : "";
    const desc = descIdx > -1 ? cols[descIdx] : "";
    const amount = normalizeAmount(cols, p.mapping);
    const guessed = p.overrideCat[i] !== undefined ? p.overrideCat[i] : guessCategory(desc);
    return `<tr>
      <td><input type="checkbox" data-inc-idx="${i}" ${p.include[i] ? "checked" : ""}/></td>
      <td>${esc(date)}</td><td>${esc(desc)}</td>
      <td class="num" style="color:${amount < 0 ? "var(--bad)" : "var(--good)"}">${fmtMoney(amount)}</td>
      <td><select data-catoverride-idx="${i}">
        <option value="">(uncategorized)</option>
        ${state.categories.filter((c) => !c.is_archived).map((c) => `<option value="${c.id}" ${c.id === guessed ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
      </select></td>
    </tr>`;
  }).join("");

  area.innerHTML = `
    <div class="grid-2" style="margin-top:14px;">
      <fieldset><legend>Column mapping</legend>${mapRows}</fieldset>
      <fieldset><legend>Assign to account (optional)</legend>
        <select id="importAccount"><option value="">(none)</option>
          ${state.accounts.filter((a) => !a.is_archived).map((a) => `<option value="${a.id}" ${a.id === p.accountId ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
        </select>
        <p class="muted">Amount is read as a single signed "Amount" column if mapped, otherwise Credit − Debit.</p>
      </fieldset>
    </div>
    <table style="margin-top:12px;"><thead><tr><th></th><th>Date</th><th>Description</th><th class="num">Amount</th><th>Category</th></tr></thead>
    <tbody>${previewRows}</tbody></table>
    <button class="btn" id="commitImportBtn" style="margin-top:10px;">Commit import (${p.include.filter(Boolean).length} rows)</button>`;

  document.querySelectorAll("[data-map-idx]").forEach((sel) => sel.onchange = () => { p.mapping[+sel.dataset.mapIdx] = sel.value; renderImportArea(); });
  document.querySelectorAll("[data-inc-idx]").forEach((cb) => cb.onchange = () => { p.include[+cb.dataset.incIdx] = cb.checked; renderImportArea(); });
  document.querySelectorAll("[data-catoverride-idx]").forEach((sel) => sel.onchange = () => { p.overrideCat[+sel.dataset.catoverrideIdx] = sel.value || null; });
  document.getElementById("importAccount").onchange = (e) => { p.accountId = e.target.value; };
  document.getElementById("commitImportBtn").onclick = commitImport;
}
async function commitImport() {
  const p = state.importPreview;
  const dateIdx = p.mapping.indexOf("date");
  const descIdx = p.mapping.indexOf("description");
  if (dateIdx === -1 || descIdx === -1) { toast("Map both a Date and Description column first.", true); return; }
  const toInsert = [];
  p.dataRows.forEach((cols, i) => {
    if (!p.include[i]) return;
    const date = cols[dateIdx];
    const iso = normalizeDate(date);
    if (!iso) return;
    toInsert.push({
      txn_date: iso,
      month: iso.slice(0, 7),
      description: cols[descIdx] || "(no description)",
      amount: normalizeAmount(cols, p.mapping),
      category_id: p.overrideCat[i] !== undefined ? p.overrideCat[i] : guessCategory(cols[descIdx] || ""),
      account_id: p.accountId || null,
      source: "import",
    });
  });
  if (!toInsert.length) { toast("Nothing to import.", true); return; }
  const { data, error } = await sb.from("transactions").insert(toInsert).select();
  if (error) { toast(`Import failed: ${error.message}`, true); return; }
  state.transactions.unshift(...data);
  state.importPreview = null;
  toast(`Imported ${data.length} transactions.`);
  renderTab();
}
function normalizeDate(s) {
  if (!s) return null;
  s = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    let [, mm, dd, yy] = m;
    if (yy.length === 2) yy = "20" + yy;
    return `${yy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  const d = new Date(s);
  if (!isNaN(d)) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return null;
}

// ───────────────────────────── goals tab ─────────────────────────────

function renderGoals() {
  const goals = state.goals.filter((g) => !g.is_archived);
  return `
  <div class="card">
    <h2>Goals</h2>
    ${goals.map(goalCard).join("") || `<div class="empty-hint">No goals yet.</div>`}
    <button class="btn secondary" id="addGoal" style="margin-top:8px;">+ Add goal</button>
  </div>`;
}
function estimatePace(accountId) {
  if (!accountId) return null;
  const amounts = state.allocations
    .filter((al) => al.breakdown && al.breakdown[accountId])
    .slice(0, 3)
    .map((al) => Number(al.breakdown[accountId]));
  if (!amounts.length) return null;
  return amounts.reduce((s, a) => s + a, 0) / amounts.length;
}
function goalCard(g) {
  const cur = goalCurrent(g);
  const pct = Math.min(100, (cur / Number(g.target_amount)) * 100 || 0);
  const pace = estimatePace(g.linked_account_id);
  let paceLine = "No allocation history yet for this account.";
  if (pace && pace > 0) {
    const monthsLeft = Math.max(0, Math.ceil((Number(g.target_amount) - cur) / pace));
    paceLine = cur >= Number(g.target_amount) ? "Goal reached." : `~${monthsLeft} month(s) at recent pace (${fmtMoney(pace)}/mo)`;
  } else if (!g.linked_account_id) {
    paceLine = "Not linked to an account — update manually.";
  }
  return `<div class="card" style="background:var(--surface-2);">
    <div class="grid-2">
      <div>
        <label class="muted">Name</label>
        <input class="cell" data-table="goals" data-id="${g.id}" data-field="name" value="${esc(g.name)}" />
        <label class="muted" style="margin-top:8px;display:block;">Target amount</label>
        <input class="cell num-input" data-table="goals" data-id="${g.id}" data-field="target_amount" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${g.target_amount}" />
        <label class="muted" style="margin-top:8px;display:block;">Target date</label>
        <input class="cell" data-table="goals" data-id="${g.id}" data-field="target_date" type="date" value="${g.target_date || ""}" />
      </div>
      <div>
        <label class="muted">Linked account</label>
        <select class="cell" data-table="goals" data-id="${g.id}" data-field="linked_account_id" data-cast="nullable">
          <option value="">(none — track manually)</option>
          ${state.accounts.filter((a) => !a.is_archived).map((a) => `<option value="${a.id}" ${a.id === g.linked_account_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
        </select>
        ${!g.linked_account_id ? `<label class="muted" style="margin-top:8px;display:block;">Current amount</label>
          <input class="cell num-input" data-table="goals" data-id="${g.id}" data-field="manual_current_amount" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${g.manual_current_amount ?? 0}" />` : ""}
        <label class="muted" style="margin-top:8px;display:block;">Notes</label>
        <input class="cell" data-table="goals" data-id="${g.id}" data-field="notes" value="${esc(g.notes || "")}" />
      </div>
    </div>
    <div class="progress-bar" style="margin-top:12px;"><div style="width:${pct}%"></div></div>
    <div class="muted" style="margin-top:4px;">${fmtMoney(cur)} / ${fmtMoney(g.target_amount)} &middot; ${paceLine}</div>
    <button class="icon-btn" data-archive-goal="${g.id}" style="margin-top:6px;">Archive goal</button>
  </div>`;
}
function wireGoals() {
  document.getElementById("addGoal").onclick = async () => {
    const r = await insertRow("goals", { name: "New goal", target_amount: 1000 });
    if (r) { state.goals.push(r); renderTab(); }
  };
  document.querySelectorAll("[data-archive-goal]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.archiveGoal;
    if (await updateRow("goals", id, { is_archived: true })) {
      const g = state.goals.find((x) => x.id === id); if (g) g.is_archived = true;
      renderTab();
    }
  });
  wireAutosave();
}

// ───────────────────────────── profile tab ─────────────────────────────

function ageFromBirthYear(y) {
  if (!y) return null;
  return new Date().getFullYear() - Number(y);
}
const INCOME_TREATMENTS = {
  w2: { label: "W2 wages", earned: true, seTax: false },
  self_employment: { label: "Self-employment / 1099", earned: true, seTax: true },
  k1_active: { label: "K-1 (active / general partner)", earned: true, seTax: true },
  k1_passive: { label: "K-1 (passive LLC/partnership)", earned: false, seTax: false },
  c_corp_dividend: { label: "C-corp dividend", earned: false, seTax: false },
  interest: { label: "Interest", earned: false, seTax: false },
  rental: { label: "Rental income", earned: false, seTax: false },
  other: { label: "Other", earned: false, seTax: false },
};
const INCOME_PAY_TYPES = {
  regular: "Regular / recurring",
  bonus: "Bonus / lump-sum",
};
const INCOME_FREQUENCIES = {
  annual: { label: "Annual (1x/yr)", perYear: 1 },
  semiannual: { label: "Semi-annual (2x/yr)", perYear: 2 },
  quarterly: { label: "Quarterly (4x/yr)", perYear: 4 },
  monthly: { label: "Monthly (12x/yr)", perYear: 12 },
  biweekly: { label: "Biweekly (26x/yr)", perYear: 26 },
  weekly: { label: "Weekly (52x/yr)", perYear: 52 },
  one_time: { label: "One-time / ad hoc", perYear: 1 },
};
function incomeAnnualAmount(s) {
  return Number(s.amount);
}
function incomePerPaymentAmount(s) {
  return Number(s.amount) / (INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1);
}
function incomeDeductionsPerPayment(s) {
  return Number(s.deduction_401k || 0) + Number(s.deduction_hsa || 0) + Number(s.deduction_other || 0);
}
// FICA (Social Security + Medicare) wages exclude HSA/other cafeteria-plan pre-tax deductions, but NOT
// traditional 401k — 401k deferrals reduce federal/state taxable wages, not FICA wages.
function incomeFicaWages(s) {
  return incomePerPaymentAmount(s) - Number(s.deduction_hsa || 0) - Number(s.deduction_other || 0);
}
function incomeTaxableWages(s) {
  return incomePerPaymentAmount(s) - incomeDeductionsPerPayment(s);
}
// ───────────── 401k account projection helpers ─────────────
// Per-source monthly 401k contribution + employer match, used to project a linked
// 401k account's balance forward — contributions/match only, no market return.
function k401SourceAnnualMatch(s, p) {
  if (!p || p.employer_match_pct == null || p.employer_match_limit_pct == null) return 0;
  const perYear = INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1;
  const annualEmployee = Number(s.deduction_401k || 0) * perYear;
  const annualGross = incomeAnnualAmount(s);
  const matchLimitBase = annualGross * Number(p.employer_match_limit_pct) / 100;
  const matched = Math.min(annualEmployee, matchLimitBase);
  return matched * Number(p.employer_match_pct) / 100;
}
function k401SourceMonthlyContribution(s, p) {
  const perYear = INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1;
  const annualEmployee = Number(s.deduction_401k || 0) * perYear;
  return (annualEmployee + k401SourceAnnualMatch(s, p)) / 12;
}
function k401MonthlyContribution(accountId) {
  const p = state.profile || {};
  return state.incomeSources.filter((s) => !s.is_archived && s.k401_account_id === accountId)
    .reduce((sum, s) => sum + k401SourceMonthlyContribution(s, p), 0);
}
function monthsBetween(isoDate, to) {
  if (!isoDate) return 0;
  return Math.max(0, (to - new Date(isoDate)) / (1000 * 60 * 60 * 24 * 30.44));
}
// The "current" value to use for a 401k account anywhere else in the app: its last real
// statement balance, fast-forwarded by projected contributions+match since that statement
// (no market growth/loss assumed — that only updates when you log a new reconciliation).
function accountEffectiveBalance(a) {
  if (a.type === "401k" && a.last_reconciled_date && a.last_reconciled_balance != null) {
    const months = monthsBetween(a.last_reconciled_date, new Date());
    return Number(a.last_reconciled_balance) + k401MonthlyContribution(a.id) * months;
  }
  return Number(a.balance) || 0;
}
function additionalMedicareThreshold(filingStatus) {
  if (filingStatus === "married_joint") return 250000;
  if (filingStatus === "married_separate") return 125000;
  return 200000; // single / head_of_household / unset
}
// 2025 IRS brackets/standard deduction (most recent figures we're confident in — IRS
// inflation-adjusts these ~2-3%/yr and recent legislation changed some amounts, so
// treat this as an approximation; override with your own % above if you know better).
const STANDARD_DEDUCTION_2025 = { single: 15000, married_joint: 30000, married_separate: 15000, head_of_household: 22500 };
const SS_WAGE_BASE_2025 = 176100; // SSA's 2025 cap — adjusts yearly, override below if you have a more current figure
const FEDERAL_BRACKETS_2025 = {
  single: [[0.10, 11925], [0.12, 48475], [0.22, 103350], [0.24, 197300], [0.32, 250525], [0.35, 626350], [0.37, Infinity]],
  married_joint: [[0.10, 23850], [0.12, 96950], [0.22, 206700], [0.24, 394600], [0.32, 501050], [0.35, 751600], [0.37, Infinity]],
  married_separate: [[0.10, 11925], [0.12, 48475], [0.22, 103350], [0.24, 197300], [0.32, 250525], [0.35, 375800], [0.37, Infinity]],
  head_of_household: [[0.10, 17000], [0.12, 64850], [0.22, 103350], [0.24, 197300], [0.32, 250500], [0.35, 626350], [0.37, Infinity]],
};
function federalBracketsFor(filingStatus) {
  return FEDERAL_BRACKETS_2025[filingStatus] || FEDERAL_BRACKETS_2025.single;
}
// 2025 qualified-dividend / long-term-capital-gains brackets — same confidence caveat as
// the ordinary brackets above. Dividend income "stacks" on top of ordinary taxable income:
// it fills whatever LTCG bracket(s) sit above your ordinary income, so the rate that
// applies depends on your total income, not just the dividend amount alone.
const LTCG_BRACKETS_2025 = {
  single: [[0, 48350], [0.15, 533400], [0.20, Infinity]],
  married_joint: [[0, 96700], [0.15, 600050], [0.20, Infinity]],
  married_separate: [[0, 48350], [0.15, 300000], [0.20, Infinity]],
  head_of_household: [[0, 64750], [0.15, 566700], [0.20, Infinity]],
};
function computeQualifiedDividendTax(ordinaryTaxableIncome, divAmount, filingStatus) {
  if (divAmount <= 0) return { tax: 0, rate: 0 };
  const brackets = LTCG_BRACKETS_2025[filingStatus] || LTCG_BRACKETS_2025.single;
  const stackLower = ordinaryTaxableIncome, stackUpper = ordinaryTaxableIncome + divAmount;
  let tax = 0, bracketLower = 0;
  for (const [rate, upTo] of brackets) {
    const sliceLower = Math.max(bracketLower, stackLower);
    const sliceUpper = Math.min(upTo, stackUpper);
    if (sliceUpper > sliceLower) tax += (sliceUpper - sliceLower) * rate;
    bracketLower = upTo;
  }
  return { tax, rate: (tax / divAmount) * 100 };
}
function computeFederalTax(taxableIncome, filingStatus) {
  const brackets = federalBracketsFor(filingStatus);
  let tax = 0, lower = 0;
  for (const [rate, upTo] of brackets) {
    if (taxableIncome <= lower) break;
    tax += (Math.min(taxableIncome, upTo) - lower) * rate;
    lower = upTo;
  }
  return tax;
}
function federalMarginalRate(taxableIncome, filingStatus) {
  const brackets = federalBracketsFor(filingStatus);
  let lower = 0;
  for (const [rate, upTo] of brackets) {
    if (taxableIncome <= upTo) return rate;
    lower = upTo;
  }
  return brackets[brackets.length - 1][0];
}
function incomeTaxableWagesAnnual(s) {
  return incomeAnnualAmount(s) - incomeDeductionsPerPayment(s) * (INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1);
}
// How much should THIS source's per-paycheck 401k/HSA deduction be to hit the annual
// limit, net of whatever's already being contributed (from this source or any other)?
// Income sources are a priority list (drag to reorder — sort_order IS the priority):
// earlier sources get first claim on the annual limit; a later source's Max only
// accounts for what higher-priority (earlier) sources already have, never what
// comes after it, so dragging the bonus below the base and hitting Max on each in
// order always gives "6% base, then whatever room is left, to the bonus."
function computeMaxDeductionPerPaycheck(sourceId, deductionField, limitProfileField) {
  const limit = state.profile?.[limitProfileField];
  if (limit == null) return null;
  const rows = state.incomeSources.filter((s) => !s.is_archived);
  const src = rows.find((s) => s.id === sourceId);
  if (!src) return null;
  const perYear = (s) => INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1;
  const higherPriorityAnnual = rows
    .filter((r) => r.id !== src.id && Number(r.sort_order) < Number(src.sort_order))
    .reduce((sum, r) => sum + Number(r[deductionField] || 0) * perYear(r), 0);
  const remaining = Math.max(0, Number(limit) - higherPriorityAnnual);
  return remaining / perYear(src);
}
async function reorderIncomeSources(draggedId, targetId) {
  const rows = state.incomeSources.filter((s) => !s.is_archived).sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
  const fromIdx = rows.findIndex((r) => r.id === draggedId);
  const toIdx = rows.findIndex((r) => r.id === targetId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
  const [moved] = rows.splice(fromIdx, 1);
  rows.splice(toIdx, 0, moved);
  for (let i = 0; i < rows.length; i++) {
    if (Number(rows[i].sort_order) !== i) {
      rows[i].sort_order = i;
      await updateRow("income_sources", rows[i].id, { sort_order: i });
    }
  }
  renderTab();
}
// Aggregate tax context shared by Income Sources summary and Budget's timing-aware sync —
// computed once from the full income source list + profile so every per-source net
// calculation uses the same withholding assumptions.
function computeIncomeTaxContext(allActiveSources, p) {
  const perYear = (s) => INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1;
  const w2Rows = allActiveSources.filter((r) => r.treatment === "w2");
  const ficaWagesAnnual = w2Rows.reduce((s, r) => s + incomeFicaWages(r) * perYear(r), 0);
  const usingAutoSsCap = p.ss_wage_base == null;
  const ssWageBase = p.ss_wage_base != null ? Number(p.ss_wage_base) : SS_WAGE_BASE_2025;
  const medThreshold = additionalMedicareThreshold(p.filing_status);
  const ordinaryTaxableBase = allActiveSources.filter((r) => r.treatment !== "c_corp_dividend")
    .reduce((s, r) => s + incomeTaxableWagesAnnual(r), 0);
  const stdDeduction = STANDARD_DEDUCTION_2025[p.filing_status] ?? STANDARD_DEDUCTION_2025.single;
  const federalTaxableIncome = Math.max(0, ordinaryTaxableBase - stdDeduction);
  const estFederalTaxAnnual = computeFederalTax(federalTaxableIncome, p.filing_status);
  const autoEffectiveFedPct = ordinaryTaxableBase > 0 ? (estFederalTaxAnnual / ordinaryTaxableBase) * 100 : 0;
  const marginalFedPct = federalMarginalRate(federalTaxableIncome, p.filing_status) * 100;
  const usingAutoFed = p.fed_withholding_pct == null;
  const withholdingPct = (s) => s.pay_type === "bonus"
    ? { fed: p.supplemental_fed_withholding_pct != null ? Number(p.supplemental_fed_withholding_pct) : 22, state: Number(p.supplemental_state_withholding_pct) || 0 }
    : { fed: p.fed_withholding_pct != null ? Number(p.fed_withholding_pct) : autoEffectiveFedPct, state: Number(p.state_withholding_pct) || 0 };
  return {
    w2Rows, ficaWagesAnnual, usingAutoSsCap, ssWageBase, medThreshold, ordinaryTaxableBase,
    stdDeduction, federalTaxableIncome, estFederalTaxAnnual, autoEffectiveFedPct, marginalFedPct,
    usingAutoFed, withholdingPct,
  };
}
function incomeNetPerPayment(s, ctx) {
  const isW2 = s.treatment === "w2";
  const wPct = ctx.withholdingPct(s);
  const ssThis = isW2 ? 0.062 * incomeFicaWages(s) : 0;
  const medThis = isW2 ? 0.0145 * incomeFicaWages(s) : 0;
  const fedThis = isW2 ? (wPct.fed / 100) * incomeTaxableWages(s) : 0;
  const stateThis = isW2 ? (wPct.state / 100) * incomeTaxableWages(s) : 0;
  return { net: incomePerPaymentAmount(s) - incomeDeductionsPerPayment(s) - ssThis - medThis - fedThis - stateThis, ssThis, medThis, fedThis, stateThis, isW2, wPct };
}
function buildIncomeTaxCtx() {
  return computeIncomeTaxContext(state.incomeSources.filter((s) => !s.is_archived), state.profile || {});
}
// Self-employment tax (Schedule SE) on 1099/self-employment + K-1 active income — nobody
// withholds this for you. The Social Security wage base is shared with any W2 wages
// already earned this year (W2 wages use up the cap first); Medicare has no cap, and the
// 0.9% additional-Medicare surtax threshold is also shared with W2 wages. Doesn't model
// the above-the-line half-SE-tax income deduction — a small approximation, noted in the UI.
function computeSelfEmploymentTax(rows, ctx) {
  const seGross = rows.filter((r) => r.treatment === "self_employment" || r.treatment === "k1_active")
    .reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const netEarnings = seGross * 0.9235;
  const ssRoom = Math.max(0, Number(ctx.ssWageBase) - Number(ctx.ficaWagesAnnual));
  const ssBase = Math.min(netEarnings, ssRoom);
  const socialSecurityTax = ssBase * 0.124;
  const medicareTax = netEarnings * 0.029;
  const combinedMedicareWages = Number(ctx.ficaWagesAnnual) + netEarnings;
  const surtax = 0.009 * (Math.max(0, combinedMedicareWages - ctx.medThreshold) - Math.max(0, Number(ctx.ficaWagesAnnual) - ctx.medThreshold));
  return { seGross, netEarnings, socialSecurityTax, medicareTax, surtax, total: socialSecurityTax + medicareTax + surtax };
}
// How much of a single lump payment (not already withheld anywhere) should be set
// aside for taxes, based on that income source's own treatment. W2 income is excluded
// on purpose — it's already withheld through payroll; see the bonus-gap callout above
// instead. SE tax and qualified-dividend tax are computed incrementally (with vs.
// without this lump) so bracket thresholds and the SS wage base cap are respected;
// ordinary income otherwise uses the flat current marginal rate as an estimate.
function lumpSumSetAside(source, amount, ctx, profile) {
  const rows = state.incomeSources.filter((s) => !s.is_archived);
  const stateRatePct = Number(profile.state_withholding_pct) || 0;
  if (source.treatment === "self_employment" || source.treatment === "k1_active") {
    const before = computeSelfEmploymentTax(rows, ctx).total;
    const synthetic = { treatment: source.treatment, amount, frequency: "annual" };
    const after = computeSelfEmploymentTax([...rows, synthetic], ctx).total;
    const seTax = Math.max(0, after - before);
    const ordinaryTax = amount * (ctx.marginalFedPct + stateRatePct) / 100;
    return { setAside: seTax + ordinaryTax, seTax, ordinaryTax, rateLabel: `self-employment tax + ${(ctx.marginalFedPct + stateRatePct).toFixed(1)}% marginal income tax` };
  }
  if (source.treatment === "c_corp_dividend") {
    const divGrossBefore = rows.filter((r) => r.treatment === "c_corp_dividend").reduce((s, r) => s + incomeAnnualAmount(r), 0);
    const before = computeQualifiedDividendTax(ctx.federalTaxableIncome, divGrossBefore, profile.filing_status).tax;
    const after = computeQualifiedDividendTax(ctx.federalTaxableIncome, divGrossBefore + amount, profile.filing_status).tax;
    const divTax = Math.max(0, after - before);
    return { setAside: divTax, divTax, rateLabel: "qualified dividend rate (federal only)" };
  }
  const ordinaryTax = amount * (ctx.marginalFedPct + stateRatePct) / 100;
  return { setAside: ordinaryTax, ordinaryTax, rateLabel: `${(ctx.marginalFedPct + stateRatePct).toFixed(1)}% marginal income tax (federal + state)` };
}
// Same idea as lumpSumSetAside, but for a RECURRING source's regular monthly
// installment rather than a one-off extra payment — so it applies this year's
// blended rate for that income type (total annual tax on that bucket ÷ that bucket's
// annual gross) to the month's slice, instead of incremental/marginal math meant for
// an ad hoc amount on top of what's already configured.
function monthlyTaxReserve(source, monthlyAmount, ctx, profile, rows) {
  const stateRatePct = Number(profile.state_withholding_pct) || 0;
  if (source.treatment === "self_employment" || source.treatment === "k1_active") {
    const se = computeSelfEmploymentTax(rows, ctx);
    const seRate = se.seGross > 0 ? se.total / se.seGross : 0;
    return monthlyAmount * seRate + monthlyAmount * (ctx.marginalFedPct + stateRatePct) / 100;
  }
  if (source.treatment === "c_corp_dividend") {
    const divGrossAnnual = rows.filter((r) => r.treatment === "c_corp_dividend").reduce((s, r) => s + incomeAnnualAmount(r), 0);
    const divTaxAnnual = computeQualifiedDividendTax(ctx.federalTaxableIncome, divGrossAnnual, profile.filing_status).tax;
    const divRate = divGrossAnnual > 0 ? divTaxAnnual / divGrossAnnual : 0;
    return monthlyAmount * divRate;
  }
  return monthlyAmount * (ctx.marginalFedPct + stateRatePct) / 100;
}
function renderTaxes() {
  const rows = state.incomeSources.filter((s) => !s.is_archived);
  const p = state.profile || {};
  const ctx = computeIncomeTaxContext(rows, p);
  const perYear = (s) => INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1;

  const fedLiability = ctx.estFederalTaxAnnual;
  const fedWithheld = ctx.w2Rows.reduce((s, r) => s + (ctx.withholdingPct(r).fed / 100) * incomeTaxableWages(r) * perYear(r), 0);
  const fedGap = fedWithheld - fedLiability;

  // How much of the federal gap is specifically bonus income under/over-withheld at the
  // flat supplemental rate vs. your actual marginal rate?
  const bonusRows = ctx.w2Rows.filter((r) => r.pay_type === "bonus");
  const bonusTaxableAnnual = bonusRows.reduce((s, r) => s + incomeTaxableWages(r) * perYear(r), 0);
  const bonusWithheld = bonusRows.reduce((s, r) => s + (ctx.withholdingPct(r).fed / 100) * incomeTaxableWages(r) * perYear(r), 0);
  const bonusAtMarginal = bonusTaxableAnnual * ctx.marginalFedPct / 100;
  const bonusGap = bonusWithheld - bonusAtMarginal;

  const stateRatePct = Number(p.state_withholding_pct) || 0;
  const hasStateRate = p.state_withholding_pct != null;
  const stateLiability = ctx.ordinaryTaxableBase * stateRatePct / 100;
  const stateWithheld = ctx.w2Rows.reduce((s, r) => s + (ctx.withholdingPct(r).state / 100) * incomeTaxableWages(r) * perYear(r), 0);
  const stateGap = stateWithheld - stateLiability;

  const se = computeSelfEmploymentTax(rows, ctx);

  // K-1 passive, interest, rental, and "other" treatments already flow into the Federal
  // ordinary-income total above (taxed at your effective rate) — broken out here purely
  // for visibility, not as something additional to add on top.
  const otherOrdinaryRows = rows.filter((r) => ["k1_passive", "interest", "rental", "other"].includes(r.treatment));
  const otherOrdinaryGross = otherOrdinaryRows.reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const otherOrdinaryEstTax = otherOrdinaryGross * ctx.autoEffectiveFedPct / 100;

  const divGross = rows.filter((r) => r.treatment === "c_corp_dividend").reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const usingAutoDiv = p.qualified_dividend_rate == null;
  const autoDiv = computeQualifiedDividendTax(ctx.federalTaxableIncome, divGross, p.filing_status);
  const divRatePct = usingAutoDiv ? autoDiv.rate : Number(p.qualified_dividend_rate);
  const divTax = usingAutoDiv ? autoDiv.tax : divGross * Number(p.qualified_dividend_rate) / 100;

  const totalLiability = fedLiability + stateLiability + se.total + divTax;
  const totalWithheld = fedWithheld + stateWithheld;
  const netResult = totalWithheld - totalLiability;
  const setAside = Math.max(0, -netResult);
  const quarterly = setAside / 4;

  return `
  <div class="card">
    <h2>Taxes <small>estimates only, not a substitute for a tax professional — federal uses real 2025 IRS brackets; state and dividends use the flat % you set in Profile</small></h2>
    <div class="grid-3">
      <div class="stat"><div class="label">Total estimated liability (annual)</div><div class="value">${fmtMoney(totalLiability)}</div></div>
      <div class="stat"><div class="label">Already withheld (W2 paychecks, annual)</div><div class="value">${fmtMoney(totalWithheld)}</div></div>
      <div class="stat"><div class="label">${netResult >= 0 ? "Estimated refund" : "You should set aside"}</div><div class="value ${netResult >= 0 ? "good" : "bad"}" style="color:var(--${netResult >= 0 ? "good" : "bad"})">${fmtMoney(Math.abs(netResult))}</div></div>
    </div>
    ${setAside > 0 ? `<p class="muted" style="margin-top:8px;">That's on top of what's already withheld from paychecks — about <strong>${fmtMoney(quarterly)}/quarter</strong> if you pay estimated taxes (typically due mid-April, June, September, and the following January).</p>` : `<p class="muted" style="margin-top:8px;">Looks like you're on track for a refund based on current numbers — nothing extra to set aside right now.</p>`}
  </div>

  <div class="card">
    <h2>Federal income tax</h2>
    <div class="grid-3">
      <div class="stat"><div class="label">Taxable income</div><div class="value">${fmtMoney(ctx.federalTaxableIncome)}</div><div class="muted">after ${fmtMoney(ctx.stdDeduction)} standard deduction</div></div>
      <div class="stat"><div class="label">Estimated liability</div><div class="value">${fmtMoney(fedLiability)}</div><div class="muted">effective ${ctx.autoEffectiveFedPct.toFixed(1)}% &middot; marginal ${ctx.marginalFedPct.toFixed(0)}%</div></div>
      <div class="stat"><div class="label">Withheld (W2 paychecks)</div><div class="value">${fmtMoney(fedWithheld)}</div></div>
    </div>
    <p class="muted" style="margin-top:8px;">${fedGap >= 0 ? "Refund" : "Owed"}: <strong style="color:var(--${fedGap >= 0 ? "good" : "bad"})">${fmtMoney(Math.abs(fedGap))}</strong></p>
    ${bonusRows.length ? `<p class="muted" style="margin-top:6px;">Of that, your bonus/supplemental income is withheld at a flat ${bonusRows[0] ? ctx.withholdingPct(bonusRows[0]).fed.toFixed(0) : 22}% vs. your ${ctx.marginalFedPct.toFixed(0)}% marginal rate — that alone is ${bonusGap >= 0 ? `withholding ${fmtMoney(bonusGap)} more than needed` : `under-withholding by about ${fmtMoney(-bonusGap)}`} on its own.</p>` : ""}
    ${otherOrdinaryGross > 0 ? `<p class="muted" style="margin-top:6px;">Of that liability, ${fmtMoney(otherOrdinaryEstTax)} is attributable to your ${fmtMoney(otherOrdinaryGross)} in K-1 passive / interest / rental / other income (${otherOrdinaryRows.map((r) => r.name).join(", ")}), taxed at your ${ctx.autoEffectiveFedPct.toFixed(1)}% effective rate — already included above, not additional.</p>` : ""}
  </div>

  <div class="card">
    <h2>State income tax ${hasStateRate ? "" : "<small>set your state withholding % in Profile to estimate this</small>"}</h2>
    ${hasStateRate ? `
    <div class="grid-3">
      <div class="stat"><div class="label">Taxable income (same base as federal)</div><div class="value">${fmtMoney(ctx.ordinaryTaxableBase)}</div></div>
      <div class="stat"><div class="label">Estimated liability</div><div class="value">${fmtMoney(stateLiability)}</div><div class="muted">at your ${stateRatePct}% rate</div></div>
      <div class="stat"><div class="label">Withheld (W2 paychecks)</div><div class="value">${fmtMoney(stateWithheld)}</div></div>
    </div>
    <p class="muted" style="margin-top:8px;">${stateGap >= 0 ? "Refund" : "Owed"}: <strong style="color:var(--${stateGap >= 0 ? "good" : "bad"})">${fmtMoney(Math.abs(stateGap))}</strong></p>
    <p class="muted" style="margin-top:6px;">Rough estimate — applies your flat withholding % to total income rather than modeling your state's real brackets/deductions. If your state has no income tax, leave this at 0.</p>
    ` : `<p class="empty-hint">No state withholding % set.</p>`}
  </div>

  <div class="card">
    <h2>Self-employment tax <small>on 1099/self-employment + K-1 active income — not withheld by anyone</small></h2>
    ${se.seGross > 0 ? `
    <div class="grid-3">
      <div class="stat"><div class="label">Net SE earnings</div><div class="value">${fmtMoney(se.netEarnings)}</div><div class="muted">92.35% of ${fmtMoney(se.seGross)} gross</div></div>
      <div class="stat"><div class="label">Social Security (12.4%)</div><div class="value">${fmtMoney(se.socialSecurityTax)}</div><div class="muted">shares your ${fmtMoney(ctx.ssWageBase)} wage base with W2 wages</div></div>
      <div class="stat"><div class="label">Medicare (2.9% + surtax)</div><div class="value">${fmtMoney(se.medicareTax + se.surtax)}</div></div>
    </div>
    <p class="muted" style="margin-top:8px;">Total SE tax: <strong style="color:var(--bad)">${fmtMoney(se.total)}</strong> — fully owed, nothing withholds this automatically.</p>
    <p class="muted" style="margin-top:6px;">Approximation — doesn't account for the above-the-line deduction of half your SE tax against income tax.</p>
    ` : `<p class="empty-hint">No self-employment or K-1 active income sources.</p>`}
  </div>

  <div class="card">
    <h2>Qualified dividends <small>C-corp distributions — rate auto-calculated from your 2025 LTCG bracket unless you set your own in Profile</small></h2>
    ${divGross > 0 ? `
    <div class="grid-2">
      <div class="stat"><div class="label">C-corp dividend income</div><div class="value">${fmtMoney(divGross)}</div></div>
      <div class="stat"><div class="label">Estimated tax${usingAutoDiv ? " (auto)" : " (your override)"}</div><div class="value">${fmtMoney(divTax)}</div><div class="muted">at ${divRatePct.toFixed(1)}%, stacked on top of ${fmtMoney(ctx.federalTaxableIncome)} ordinary taxable income</div></div>
    </div>
    <p class="muted" style="margin-top:8px;">2025 brackets: 0% up to $48,350 (single) / $96,700 (MFJ) taxable income, 15% up to $533,400 / $600,050, 20% above — approximate, verify at irs.gov.</p>
    ` : `<p class="empty-hint">No C-corp dividend income sources.</p>`}
  </div>

  <div class="card">
    <h2>Lump-sum tax set-aside <small>for a one-off or quarterly payment with nothing withheld — K-1, self-employment, dividends, interest, rental, etc.</small></h2>
    <div style="display:flex;gap:10px;align-items:end;flex-wrap:wrap;">
      <div><label class="muted">Income source</label><br/>
        <select id="lumpSource" style="min-width:220px;">
          ${rows.filter((s) => s.treatment !== "w2").map((s) => `<option value="${s.id}">${esc(s.name)} (${esc(INCOME_TREATMENTS[s.treatment]?.label || s.treatment)})</option>`).join("") || `<option value="">(no eligible income sources)</option>`}
        </select>
      </div>
      <div><label class="muted">Payment amount received</label><br/><input type="text" inputmode="decimal" id="lumpAmount" placeholder="0.00" style="width:140px;" /></div>
      <button class="btn secondary" id="lumpCalcBtn">Calculate</button>
    </div>
    <div id="lumpResult" style="margin-top:12px;"></div>
  </div>`;
}
function wireTaxes() {
  const eligibleSources = state.incomeSources.filter((s) => !s.is_archived && s.treatment !== "w2");
  const calcBtn = document.getElementById("lumpCalcBtn");
  if (!calcBtn) return;
  calcBtn.onclick = () => {
    const source = eligibleSources.find((s) => s.id === document.getElementById("lumpSource").value);
    const amount = parseFloat(document.getElementById("lumpAmount").value) || 0;
    const resultEl = document.getElementById("lumpResult");
    if (!source || amount <= 0) { resultEl.innerHTML = `<p class="muted">Pick an income source and enter a payment amount greater than 0.</p>`; return; }
    const ctx = buildIncomeTaxCtx();
    const result = lumpSumSetAside(source, amount, ctx, state.profile || {});
    const keep = amount - result.setAside;
    resultEl.innerHTML = `
      <div class="grid-3">
        <div class="stat"><div class="label">Set aside for taxes</div><div class="value" style="color:var(--bad)">${fmtMoney(result.setAside)}</div><div class="muted">${result.rateLabel}</div></div>
        <div class="stat"><div class="label">Free to save/invest</div><div class="value" style="color:var(--good)">${fmtMoney(keep)}</div></div>
        <div class="stat"><div class="label">% to taxes</div><div class="value">${((result.setAside / amount) * 100).toFixed(1)}%</div></div>
      </div>
      <div style="display:flex;gap:10px;align-items:end;flex-wrap:wrap;margin-top:12px;">
        <div><label class="muted">Send tax portion to</label><br/>
          <select id="lumpTargetAcc" style="min-width:180px;">
            <option value="">(choose account)</option>
            ${state.accounts.filter((a) => !a.is_archived).map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}
          </select>
        </div>
        <button class="btn" id="lumpApplyBtn">Record ${fmtMoney(result.setAside)} as allocated</button>
      </div>
      <p class="muted" style="margin-top:8px;">Run the remaining ${fmtMoney(keep)} through "Allocate leftover cash" on the Allocation tab to split it per your normal rules.</p>`;
    document.getElementById("lumpApplyBtn").onclick = async () => {
      const accId = document.getElementById("lumpTargetAcc").value;
      if (!accId) { toast("Choose an account first.", true); return; }
      await applyAllocationRun(result.setAside, state.month, { [accId]: result.setAside });
      renderTab();
    };
  };
}

// ───────────────────────────── projections tab ─────────────────────────────

function computeNetWorthFrom(balances, accounts) {
  return accounts.reduce((s, a) => s + (a.type === "debt" ? -balances[a.id] : balances[a.id]), 0);
}
// Projects every account's balance forward `numMonths`, assuming: linked income sources
// deposit their net (post-tax/deduction) amount into their account on schedule; the
// primary account pays all budgeted expense categories each month; whatever's left over
// in the primary account that month auto-runs through the accounts' allocation rules,
// same as clicking "Allocate" by hand. Current allocation %/fixed rules are assumed to
// stay constant — no investment growth/returns are modeled, only contributions.
function projectAccountBalances(numMonths) {
  const accounts = state.accounts.filter((a) => !a.is_archived);
  const incomeSources = state.incomeSources.filter((s) => !s.is_archived);
  const expenseCats = state.categories.filter((c) => !c.is_archived && c.kind === "expense");
  const ctx = buildIncomeTaxCtx();
  const primary = accounts.find((a) => a.is_primary) || null;
  const totalExpensesMonthly = expenseCats.reduce((s, c) => s + (Number(c.planned_amount) || 0), 0);

  const balances = {};
  accounts.forEach((a) => { balances[a.id] = accountEffectiveBalance(a); });
  const startMonth = currentMonth();
  const timeline = [{ ym: startMonth, label: monthLabel(startMonth), balances: { ...balances }, netWorth: computeNetWorthFrom(balances, accounts) }];

  let ym = startMonth;
  for (let m = 1; m <= numMonths; m++) {
    ym = shiftMonth(ym, 1);
    for (const src of incomeSources) {
      if (!src.deposit_account_id || !(src.deposit_account_id in balances)) continue;
      balances[src.deposit_account_id] += plannedIncomeForMonth(src, ym, ctx).amount;
    }
    for (const src of incomeSources) {
      if (!src.k401_account_id || !(src.k401_account_id in balances)) continue;
      balances[src.k401_account_id] += k401SourceMonthlyContribution(src, state.profile || {});
    }
    if (primary) {
      balances[primary.id] -= totalExpensesMonthly;
      const incomeToPrimary = incomeSources.filter((s) => s.deposit_account_id === primary.id)
        .reduce((s, src) => s + plannedIncomeForMonth(src, ym, ctx).amount, 0);
      const leftover = Math.max(0, incomeToPrimary - totalExpensesMonthly);
      if (leftover > 0) {
        const { breakdown } = computeAllocation(leftover);
        let totalAllocated = 0;
        for (const [accId, amt] of Object.entries(breakdown)) {
          if (accId in balances) { balances[accId] += amt; totalAllocated += amt; }
        }
        balances[primary.id] -= totalAllocated;
      }
    }
    timeline.push({ ym, label: monthLabel(ym), balances: { ...balances }, netWorth: computeNetWorthFrom(balances, accounts) });
  }
  return { timeline, accounts, primary };
}
function renderProjections() {
  const unlinkedCount = state.incomeSources.filter((s) => !s.is_archived && !s.deposit_account_id).length;
  const { timeline, accounts, primary } = projectAccountBalances(12);
  const rows = timeline.map((t) => `<tr>
    <td>${t.label}</td>
    ${accounts.map((a) => `<td class="num">${fmtMoney(t.balances[a.id])}</td>`).join("")}
    <td class="num"><strong>${fmtMoney(t.netWorth)}</strong></td>
  </tr>`).join("");
  return `
  <div class="card">
    <h2>12-month projection <small>assumes current income sources, budgeted expenses, and allocation rules stay constant — no investment growth/returns modeled, contributions only</small></h2>
    ${!primary ? `<p class="empty-hint">No account is marked "Primary" on the Accounts tab — expenses won't be deducted and leftover cash won't auto-allocate until you set one.</p>` : ""}
    ${unlinkedCount > 0 ? `<p class="empty-hint">${unlinkedCount} income source(s) have no "Deposit to" account set in the Income tab — they won't show up in any account's growth here.</p>` : ""}
    <div class="chart-wrap" style="height:280px;"><canvas id="projectionChart"></canvas></div>
  </div>
  <div class="card">
    <h2>Projected balances by month</h2>
    <div style="overflow-x:auto;">
    <table><thead><tr><th>Month</th>${accounts.map((a) => `<th class="num">${esc(a.name)}</th>`).join("")}<th class="num">Net worth</th></tr></thead>
    <tbody>${rows}</tbody></table>
    </div>
  </div>`;
}
function wireProjections() {
  const { timeline, accounts } = projectAccountBalances(12);
  const ctx = document.getElementById("projectionChart");
  state.charts.projection = new Chart(ctx, {
    type: "line",
    data: {
      labels: timeline.map((t) => t.label),
      datasets: [
        ...accounts.map((a, i) => ({ label: a.name, data: timeline.map((t) => t.balances[a.id]), borderColor: palette(accounts.length)[i], backgroundColor: "transparent", tension: 0.2 })),
        { label: "Net worth", data: timeline.map((t) => t.netWorth), borderColor: fgColor(), backgroundColor: "transparent", borderWidth: 2, tension: 0.2 },
      ],
    },
    options: { scales: { x: { ticks: { color: fgColor() } }, y: { ticks: { color: fgColor() } } }, plugins: { legend: { labels: { color: fgColor() } } } },
  });
}
function parseLocalDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}
// How many payments of this source land in calendar month ym ('YYYY-MM')? null = timing
// unknown (no next_payment_date set on a frequency that needs one, e.g. quarterly/annual).
function incomeOccurrencesInMonth(s, ym) {
  const [ty, tm] = ym.split("-").map(Number);
  if (s.frequency === "monthly") return 1;
  if (!s.next_payment_date) return null;
  const anchor = parseLocalDate(s.next_payment_date);
  if (s.frequency === "one_time") {
    return (anchor.getFullYear() === ty && anchor.getMonth() + 1 === tm) ? 1 : 0;
  }
  if (s.frequency === "annual" || s.frequency === "semiannual" || s.frequency === "quarterly") {
    const periodMonths = s.frequency === "annual" ? 12 : s.frequency === "semiannual" ? 6 : 3;
    const diffMonths = (ty - anchor.getFullYear()) * 12 + (tm - (anchor.getMonth() + 1));
    const mod = ((diffMonths % periodMonths) + periodMonths) % periodMonths;
    return mod === 0 ? 1 : 0;
  }
  if (s.frequency === "weekly" || s.frequency === "biweekly") {
    const periodDays = s.frequency === "weekly" ? 7 : 14;
    const start = new Date(ty, tm - 1, 1);
    const end = new Date(ty, tm, 1);
    const msPerDay = 86400000;
    const k0 = Math.ceil(Math.round((start - anchor) / msPerDay) / periodDays);
    let count = 0;
    let d = new Date(anchor.getTime() + k0 * periodDays * msPerDay);
    while (d < end) { if (d >= start) count++; d = new Date(d.getTime() + periodDays * msPerDay); }
    return count;
  }
  return 0;
}
function plannedIncomeForMonth(s, ym, ctx) {
  const occ = incomeOccurrencesInMonth(s, ym);
  const { net } = incomeNetPerPayment(s, ctx);
  if (occ === null) {
    const perYear = INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1;
    return { amount: (net * perYear) / 12, approx: true };
  }
  return { amount: occ * net, approx: false };
}
// Same month-timing logic as plannedIncomeForMonth, but broken out into gross pay,
// each deduction, payroll withholding, and net — for the Visuals tab's Sankey. Only
// W2 sources have real ssThis/medThis/fedThis/stateThis (see incomeNetPerPayment),
// so a K1/self-employment/dividend source's gross naturally equals its net here
// (nothing withholds those — see Taxes tab for what's still owed on them).
function plannedIncomeBreakdownForMonth(s, ym, ctx) {
  const occ = incomeOccurrencesInMonth(s, ym);
  const per = incomeNetPerPayment(s, ctx);
  const factor = occ === null ? (INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1) / 12 : occ;
  return {
    approx: occ === null,
    gross: incomePerPaymentAmount(s) * factor,
    ded401k: Number(s.deduction_401k || 0) * factor,
    dedOther: (Number(s.deduction_hsa || 0) + Number(s.deduction_other || 0)) * factor,
    withheld: (per.ssThis + per.medThis + per.fedThis + per.stateThis) * factor,
    net: per.net * factor,
  };
}
function categoryMonthOverride(categoryId, ym) {
  return state.budgetMonthOverrides.find((o) => o.category_id === categoryId && o.month === ym) || null;
}
function categoryPlannedForMonth(c, ym, ctx) {
  if (c.linked_income_source_id) {
    const src = state.incomeSources.find((s) => s.id === c.linked_income_source_id && !s.is_archived);
    if (src) return plannedIncomeForMonth(src, ym, ctx);
  }
  const override = categoryMonthOverride(c.id, ym);
  if (override) return { amount: Number(override.planned_amount) || 0, approx: false, overridden: true };
  return { amount: Number(c.planned_amount) || 0, approx: false };
}
function renderIncomeSources() {
  const rows = state.incomeSources.filter((s) => !s.is_archived).sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
  const total = rows.reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const earned = rows.filter((r) => INCOME_TREATMENTS[r.treatment]?.earned).reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const seTax = rows.filter((r) => INCOME_TREATMENTS[r.treatment]?.seTax).reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const bonus = rows.filter((r) => r.pay_type === "bonus").reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const regular = total - bonus;
  const perYear = (s) => INCOME_FREQUENCIES[s.frequency]?.perYear ?? 1;
  const annual401k = rows.reduce((s, r) => s + Number(r.deduction_401k || 0) * perYear(r), 0);
  const annualHsa = rows.reduce((s, r) => s + Number(r.deduction_hsa || 0) * perYear(r), 0);
  const w2Gross = rows.filter((r) => r.treatment === "w2").reduce((s, r) => s + incomeAnnualAmount(r), 0);
  const p = state.profile || {};
  const matchLimitBase = w2Gross * (Number(p.employer_match_limit_pct) || 0) / 100;
  const matchedContribution = Math.min(annual401k, matchLimitBase);
  const employerMatch = matchedContribution * (Number(p.employer_match_pct) || 0) / 100;
  const hasMatchInfo = p.employer_match_pct != null && p.employer_match_limit_pct != null;
  const limit401k = p.contribution_limit_401k != null ? Number(p.contribution_limit_401k) : null;
  const limitHsa = p.contribution_limit_hsa != null ? Number(p.contribution_limit_hsa) : null;
  const room401k = limit401k != null ? limit401k - annual401k : null;
  const roomHsa = limitHsa != null ? limitHsa - annualHsa : null;

  const ctx = computeIncomeTaxContext(rows, p);
  const { w2Rows, usingAutoSsCap, ssWageBase, medThreshold, federalTaxableIncome, stdDeduction,
    autoEffectiveFedPct, marginalFedPct, usingAutoFed, withholdingPct } = ctx;
  const ficaWagesAnnual = ctx.ficaWagesAnnual;
  const ssAnnual = 0.062 * Math.min(ficaWagesAnnual, ssWageBase);
  const medicareAnnual = 0.0145 * ficaWagesAnnual + 0.009 * Math.max(0, ficaWagesAnnual - medThreshold);
  const fedWithholdingAnnual = w2Rows.reduce((s, r) => s + (withholdingPct(r).fed / 100) * incomeTaxableWages(r) * perYear(r), 0);
  const stateWithholdingAnnual = w2Rows.reduce((s, r) => s + (withholdingPct(r).state / 100) * incomeTaxableWages(r) * perYear(r), 0);
  const w2PretaxAnnual = w2Rows.reduce((s, r) => s + incomeDeductionsPerPayment(r) * perYear(r), 0);
  const netTakeHomeAnnual = w2Gross - w2PretaxAnnual - ssAnnual - medicareAnnual - fedWithholdingAnnual - stateWithholdingAnnual;

  const tr = rows.map((s) => {
    const expanded = state.expandedIncome.has(s.id);
    const isW2 = s.treatment === "w2";
    const { net, wPct, ssThis, medThis, fedThis, stateThis } = incomeNetPerPayment(s, ctx);
    const detailRow = expanded ? `<tr class="income-detail">
      <td></td>
      <td></td>
      <td colspan="8">
        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end;padding:6px 0;">
          <div><label class="muted" style="display:block;">401k (this paycheck)</label>
            <div style="display:flex;gap:4px;align-items:center;">
              <input class="cell num-input" id="ded401k_${s.id}" data-table="income_sources" data-id="${s.id}" data-field="deduction_401k" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${s.deduction_401k ?? 0}" style="width:95px;" />
              <span class="muted">or</span>
              <input type="text" inputmode="decimal" step="0.1" placeholder="%" data-pct401k-of="${s.id}" style="width:50px;" />
              <span class="muted">%</span>
              <button type="button" class="btn secondary" data-max401k="${s.id}" title="Set to whatever's needed to hit your annual 401k limit">Max</button>
            </div>
          </div>
          <div><label class="muted" style="display:block;">401k account</label>
            <select class="cell" data-table="income_sources" data-id="${s.id}" data-field="k401_account_id" data-cast="nullable">
              <option value="">—</option>
              ${state.accounts.filter((a) => !a.is_archived && a.type === "401k").map((a) => `<option value="${a.id}" ${a.id === s.k401_account_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
            </select>
          </div>
          <div><label class="muted" style="display:block;">HSA (this paycheck)</label>
            <div style="display:flex;gap:4px;align-items:center;">
              <input class="cell num-input" id="dedhsa_${s.id}" data-table="income_sources" data-id="${s.id}" data-field="deduction_hsa" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${s.deduction_hsa ?? 0}" style="width:110px;" />
              <button type="button" class="btn secondary" data-max-hsa="${s.id}" title="Set to whatever's needed to hit your annual HSA limit">Max</button>
            </div>
          </div>
          <div><label class="muted" style="display:block;">Other pre-tax (insurance, etc.)</label><input class="cell num-input" data-table="income_sources" data-id="${s.id}" data-field="deduction_other" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${s.deduction_other ?? 0}" style="width:110px;" /></div>
        </div>
        ${isW2 ? `<div class="muted" style="padding:4px 0 8px;">Est. Social Security ${fmtMoney(ssThis)} &middot; Medicare ${fmtMoney(medThis)} &middot; Federal w/h ${fmtMoney(fedThis)} (${wPct.fed.toFixed(1)}%${s.pay_type !== "bonus" && usingAutoFed ? ", auto" : ""}) &middot; State w/h ${fmtMoney(stateThis)} (${wPct.state.toFixed(1)}%)</div>` : ""}
        <div class="muted">Net this paycheck: <strong>${fmtMoney(net)}</strong>${isW2 ? "" : " (pre-tax deductions only — no payroll tax estimate for this treatment)"}</div>
      </td>
    </tr>` : "";
    return `<tr data-row-id="${s.id}" class="draggable-row">
    <td class="drag-handle" draggable="true" data-drag-handle="${s.id}" title="Drag to reorder priority" style="cursor:grab;text-align:center;color:var(--text-dim);">&#8942;&#8942;</td>
    <td><input class="cell" data-table="income_sources" data-id="${s.id}" data-field="name" value="${esc(s.name)}" /></td>
    <td class="num"><input class="cell num-input" data-table="income_sources" data-id="${s.id}" data-field="amount" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${s.amount}" style="min-width:100px;" /></td>
    <td><select class="cell" data-table="income_sources" data-id="${s.id}" data-field="frequency">${Object.entries(INCOME_FREQUENCIES).map(([v, m]) => `<option value="${v}" ${v === s.frequency ? "selected" : ""}>${m.label}</option>`).join("")}</select></td>
    <td><input class="cell" data-table="income_sources" data-id="${s.id}" data-field="next_payment_date" type="date" value="${s.next_payment_date || ""}" style="min-width:140px;" /></td>
    <td><select class="cell" data-table="income_sources" data-id="${s.id}" data-field="pay_type">${Object.entries(INCOME_PAY_TYPES).map(([v, l]) => `<option value="${v}" ${v === s.pay_type ? "selected" : ""}>${l}</option>`).join("")}</select></td>
    <td><select class="cell" data-table="income_sources" data-id="${s.id}" data-field="treatment">${Object.entries(INCOME_TREATMENTS).map(([v, m]) => `<option value="${v}" ${v === s.treatment ? "selected" : ""}>${m.label}</option>`).join("")}</select></td>
    <td><select class="cell" data-table="income_sources" data-id="${s.id}" data-field="deposit_account_id" data-cast="nullable">
      <option value="">—</option>
      ${state.accounts.filter((a) => !a.is_archived).map((a) => `<option value="${a.id}" ${a.id === s.deposit_account_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
    </select></td>
    <td class="num muted">${fmtMoney(incomePerPaymentAmount(s))}</td>
    <td class="row-actions">
      <button class="icon-btn" data-toggle-deductions="${s.id}" title="401k / HSA / other deductions">${expanded ? "▾" : "▸"}</button>
      <button class="icon-btn" data-archive-income="${s.id}" title="Archive">&#128465;</button>
    </td>
  </tr>${detailRow}`;
  }).join("");
  return `
  <div class="card">
    <h2>Income sources <small>amount is GROSS annual total — per-payment is calculated from frequency; drag &#8942;&#8942; to set priority (earlier = first claim on 401k/HSA limits via Max); click ▸ to log 401k/HSA/other deductions per paycheck</small></h2>
    <div style="overflow-x:auto;">
    <table style="min-width:1160px;"><thead><tr><th style="width:28px;" title="Drag to reorder priority">Pri.</th><th style="min-width:180px;">Source</th><th class="num" style="min-width:100px;">Annual amount</th><th style="min-width:140px;">Frequency</th><th style="min-width:140px;">Next payment</th><th style="min-width:150px;">Pay type</th><th style="min-width:160px;">Tax treatment</th><th style="min-width:150px;">Deposit to</th><th class="num" style="min-width:90px;">≈ Per payment</th><th></th></tr></thead>
    <tbody>${tr || `<tr><td colspan="10" class="empty-hint">No income sources yet.</td></tr>`}</tbody></table>
    </div>
    <button class="btn secondary" id="addIncomeSource" style="margin-top:8px;">+ Add income source</button>
    <div class="grid-3" style="margin-top:14px;">
      <div class="stat"><div class="label">Total est. annual income (gross)</div><div class="value">${fmtMoney(total)}</div></div>
      <div class="stat"><div class="label">Regular (safe to budget monthly)</div><div class="value">${fmtMoney(regular)}</div></div>
      <div class="stat"><div class="label">Bonus (treat as lump-sum, not baseline)</div><div class="value">${fmtMoney(bonus)}</div></div>
    </div>
    <div class="grid-3" style="margin-top:10px;">
      <div class="stat"><div class="label">Earned (counts for IRA/401k)</div><div class="value">${fmtMoney(earned)}</div></div>
      <div class="stat"><div class="label">Subject to self-employment tax</div><div class="value">${fmtMoney(seTax)}</div></div>
      <div class="stat"><div class="label">Est. employer 401k match (annual)${hasMatchInfo ? "" : " <span class='muted'>— set below</span>"}</div><div class="value">${fmtMoney(employerMatch)}</div></div>
    </div>
    <div class="grid-2" style="margin-top:10px;">
      <div class="stat"><div class="label">Your 401k contributions (annual)</div><div class="value">${fmtMoney(annual401k)}</div>
        ${limit401k != null ? `<div class="muted">of ${fmtMoney(limit401k)} limit — <strong style="color:var(--${room401k >= 0 ? "good" : "bad"})">${room401k >= 0 ? fmtMoney(room401k) + " room left" : fmtMoney(-room401k) + " OVER limit"}</strong></div>` : `<div class="muted">set your annual limit below to see room left</div>`}
      </div>
      <div class="stat"><div class="label">Your HSA contributions (annual)</div><div class="value">${fmtMoney(annualHsa)}</div>
        ${limitHsa != null ? `<div class="muted">of ${fmtMoney(limitHsa)} limit — <strong style="color:var(--${roomHsa >= 0 ? "good" : "bad"})">${roomHsa >= 0 ? fmtMoney(roomHsa) + " room left" : fmtMoney(-roomHsa) + " OVER limit"}</strong></div>` : `<div class="muted">set your annual limit below to see room left</div>`}
      </div>
    </div>
    <h2 style="margin-top:18px;">W2 payroll taxes (est.) <small>Social Security/Medicare computed directly; federal auto-calculated from your total income (2025 IRS brackets — see note below) unless you set your own % above; state is manual</small></h2>
    <div class="grid-3">
      <div class="stat"><div class="label">Social Security (annual)</div><div class="value">${fmtMoney(ssAnnual)}</div><div class="muted">capped at ${fmtMoney(ssWageBase)} wage base${usingAutoSsCap ? " (auto, 2025 — override below)" : ""}</div></div>
      <div class="stat"><div class="label">Medicare (annual)</div><div class="value">${fmtMoney(medicareAnnual)}</div><div class="muted">incl. 0.9% surtax over ${fmtMoney(medThreshold)}</div></div>
      <div class="stat"><div class="label">Federal + state withholding (annual)</div><div class="value">${fmtMoney(fedWithholdingAnnual + stateWithholdingAnnual)}</div></div>
    </div>
    <div class="grid-2" style="margin-top:10px;">
      <div class="stat"><div class="label">Federal effective rate${usingAutoFed ? " (auto)" : " (your override)"}</div><div class="value">${autoEffectiveFedPct.toFixed(1)}%</div><div class="muted">on taxable income ${fmtMoney(federalTaxableIncome)} (after ${fmtMoney(stdDeduction)} standard deduction)</div></div>
      <div class="stat"><div class="label">Federal marginal rate</div><div class="value">${marginalFedPct.toFixed(0)}%</div><div class="muted">your bonus's flat ${withholdingPct({ pay_type: "bonus" }).fed}% withholding may under/over-withhold vs. this — true up at tax time</div></div>
    </div>
    <div class="stat" style="margin-top:10px;"><div class="label">Est. net take-home from W2 sources (annual)</div><div class="value">${fmtMoney(netTakeHomeAnnual)}</div></div>
    <p class="muted" style="margin-top:10px;">Federal estimate uses 2025 IRS brackets/standard deduction by filing status — the most recent figures we're confident citing; the IRS adjusts these ~2-3%/yr and recent legislation changed some amounts, so treat this as approximate and set your own % above if you find a more precise figure on a paystub. Excludes C-corp dividend income (likely taxed at lower qualified-dividend rates, not modeled here).</p>
    <p class="muted" style="margin-top:10px;">401k/HSA contributions never hit your bank account — update those account balances directly on the Accounts tab when you see them post. Non-W2 income (K-1, dividends, interest, self-employment) isn't payroll-withheld here; budget for quarterly estimated taxes separately.</p>
  </div>`;
}
function wireIncomeSources() {
  wireAutosave();
  let draggedId = null;
  document.querySelectorAll("[data-drag-handle]").forEach((handle) => {
    handle.ondragstart = (e) => {
      draggedId = handle.dataset.dragHandle;
      e.dataTransfer.effectAllowed = "move";
      try { e.dataTransfer.setData("text/plain", draggedId); } catch {}
      handle.closest("tr")?.classList.add("dragging");
    };
    handle.ondragend = () => { handle.closest("tr")?.classList.remove("dragging"); draggedId = null; };
  });
  document.querySelectorAll("tr[data-row-id]").forEach((row) => {
    row.ondragover = (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; };
    row.ondrop = async (e) => {
      e.preventDefault();
      const targetId = row.dataset.rowId;
      if (!draggedId || draggedId === targetId) return;
      await reorderIncomeSources(draggedId, targetId);
      draggedId = null;
    };
  });
  document.getElementById("addIncomeSource").onclick = async () => {
    const r = await insertRow("income_sources", { name: "New income source", amount: 0, treatment: "w2", pay_type: "regular", frequency: "annual", sort_order: state.incomeSources.length });
    if (r) { state.incomeSources.push(r); renderTab(); }
  };
  document.querySelectorAll("[data-pct401k-of]").forEach((pctInput) => pctInput.onchange = () => {
    const id = pctInput.dataset.pct401kOf;
    const s = state.incomeSources.find((x) => x.id === id);
    if (!s) return;
    const dollarInput = document.getElementById(`ded401k_${id}`);
    dollarInput.value = (Number(pctInput.value || 0) / 100 * incomePerPaymentAmount(s)).toFixed(2);
    dollarInput.dispatchEvent(new Event("change"));
  });
  document.querySelectorAll("[data-max401k]").forEach((b) => b.onclick = () => {
    const id = b.dataset.max401k;
    const max = computeMaxDeductionPerPaycheck(id, "deduction_401k", "contribution_limit_401k");
    if (max == null) { toast("Set your 401k annual contribution limit in Profile first.", true); return; }
    const input = document.getElementById(`ded401k_${id}`);
    input.value = max.toFixed(2);
    input.dispatchEvent(new Event("change"));
  });
  document.querySelectorAll("[data-max-hsa]").forEach((b) => b.onclick = () => {
    const id = b.dataset.maxHsa;
    const max = computeMaxDeductionPerPaycheck(id, "deduction_hsa", "contribution_limit_hsa");
    if (max == null) { toast("Set your HSA annual contribution limit in Profile first.", true); return; }
    const input = document.getElementById(`dedhsa_${id}`);
    input.value = max.toFixed(2);
    input.dispatchEvent(new Event("change"));
  });
  document.querySelectorAll("[data-toggle-deductions]").forEach((b) => b.onclick = () => {
    const id = b.dataset.toggleDeductions;
    if (state.expandedIncome.has(id)) state.expandedIncome.delete(id); else state.expandedIncome.add(id);
    renderTab();
  });
  document.querySelectorAll("[data-archive-income]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.archiveIncome;
    if (await updateRow("income_sources", id, { is_archived: true })) {
      const s = state.incomeSources.find((x) => x.id === id); if (s) s.is_archived = true;
      renderTab();
    }
  });
}
function renderProfile() {
  const p = state.profile || {};
  const age = ageFromBirthYear(p.birth_year);
  const field = (label, inner) => `<div style="margin-bottom:12px;"><label class="muted" style="display:block;margin-bottom:3px;">${label}</label>${inner}</div>`;
  const sel = (id, options, value) => `<select id="${id}">${options.map(([v, l]) => `<option value="${v}" ${v === (value || "") ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  return `
  <div class="card">
    <h2>Profile <small>context used only to tailor advice — never shown to anyone, not used in any budget math</small></h2>
    <div class="grid-2">
      <div>
        ${field("Birth year" + (age != null ? ` (age ~${age})` : ""), `<input type="text" inputmode="decimal" step="1" min="1900" max="2100" id="pf_birth_year" placeholder="e.g. 1997" value="${p.birth_year ?? ""}" />`)}
        ${field("Employment status", sel("pf_employment_status", [["", "—"], ["w2", "W-2 employee"], ["self_employed", "Self-employed"], ["unemployed", "Unemployed"], ["retired", "Retired"], ["other", "Other"]], p.employment_status))}
        ${field("Pay frequency", sel("pf_pay_frequency", [["", "—"], ["weekly", "Weekly"], ["biweekly", "Biweekly"], ["semimonthly", "Semimonthly"], ["monthly", "Monthly"]], p.pay_frequency))}
        ${field("Filing status", sel("pf_filing_status", [["", "—"], ["single", "Single"], ["married_joint", "Married filing jointly"], ["married_separate", "Married filing separately"], ["head_of_household", "Head of household"]], p.filing_status))}
        ${field("State (2-letter)", `<input type="text" id="pf_state" maxlength="2" style="width:60px;text-transform:uppercase;" value="${esc(p.state || "")}" />`)}
        ${field("Dependents", `<input type="text" inputmode="decimal" step="1" id="pf_dependents" value="${p.dependents ?? 0}" />`)}
      </div>
      <div>
        ${field("Risk tolerance", sel("pf_risk_tolerance", [["", "—"], ["conservative", "Conservative"], ["moderate", "Moderate"], ["aggressive", "Aggressive"]], p.risk_tolerance))}
        ${field("Target retirement age", `<input type="text" inputmode="decimal" step="1" id="pf_retirement_target_age" value="${p.retirement_target_age ?? ""}" />`)}
        ${field("Employer 401k match — matches this % of your contribution", `<input type="text" inputmode="decimal" step="0.1" id="pf_employer_match_pct" value="${p.employer_match_pct ?? ""}" />`)}
        ${field("...up to this % of salary contributed", `<input type="text" inputmode="decimal" step="0.1" id="pf_employer_match_limit_pct" value="${p.employer_match_limit_pct ?? ""}" />`)}
        ${field("401k annual contribution limit <span class='muted'>(this year's IRS elective-deferral limit — check irs.gov, it changes yearly)</span>", `<input type="text" inputmode="decimal" step="1" id="pf_contribution_limit_401k" value="${p.contribution_limit_401k ?? ""}" />`)}
        ${field("On an HSA-eligible health plan?", `<input type="checkbox" id="pf_hsa_eligible" ${p.hsa_eligible ? "checked" : ""} />`)}
        ${field("HSA annual contribution limit <span class='muted'>(this year's IRS limit — self-only vs family differ)</span>", `<input type="text" inputmode="decimal" step="1" id="pf_contribution_limit_hsa" value="${p.contribution_limit_hsa ?? ""}" />`)}
        ${field("Social Security wage base <span class='muted'>(the SSA's cap — SS tax stops above this; leave blank to use our 2025 estimate of $176,100, verify at ssa.gov since it adjusts yearly)</span>", `<input type="text" inputmode="decimal" step="1" id="pf_ss_wage_base" value="${p.ss_wage_base ?? ""}" />`)}
        ${field("Regular paycheck federal withholding % <span class='muted'>(leave blank to auto-calculate from your total income in Income Sources — fill in only if you've got a more precise number off a real paystub)</span>", `<input type="text" inputmode="decimal" step="0.1" id="pf_fed_withholding_pct" value="${p.fed_withholding_pct ?? ""}" />`)}
        ${field("Regular paycheck state withholding %", `<input type="text" inputmode="decimal" step="0.1" id="pf_state_withholding_pct" value="${p.state_withholding_pct ?? ""}" />`)}
        ${field("Bonus/supplemental federal withholding % <span class='muted'>(leave blank to default to the standard 22% flat supplemental rate — confirm on a real bonus paystub if you can)</span>", `<input type="text" inputmode="decimal" step="0.1" id="pf_supplemental_fed_withholding_pct" value="${p.supplemental_fed_withholding_pct ?? ""}" />`)}
        ${field("Bonus/supplemental state withholding %", `<input type="text" inputmode="decimal" step="0.1" id="pf_supplemental_state_withholding_pct" value="${p.supplemental_state_withholding_pct ?? ""}" />`)}
        ${field("Qualified dividend / long-term capital gains rate % <span class='muted'>(for C-corp dividends — typically 0/15/20% depending on income; leave blank to exclude from the Taxes page estimate)</span>", `<input type="text" inputmode="decimal" step="0.1" id="pf_qualified_dividend_rate" value="${p.qualified_dividend_rate ?? ""}" />`)}
        ${field("Notes (debts/rates, upcoming plans, anything else)", `<textarea id="pf_notes" rows="4" style="width:100%;">${esc(p.notes || "")}</textarea>`)}
      </div>
    </div>
    <button class="btn" id="saveProfileBtn">Save profile</button>
  </div>`;
}
async function wireProfile() {
  wireAutosave();
  document.getElementById("saveProfileBtn").onclick = async () => {
    const val = (id) => document.getElementById(id).value;
    const payload = {
      user_id: state.user.id,
      birth_year: val("pf_birth_year") ? parseInt(val("pf_birth_year"), 10) : null,
      employment_status: val("pf_employment_status") || null,
      pay_frequency: val("pf_pay_frequency") || null,
      filing_status: val("pf_filing_status") || null,
      state: val("pf_state").toUpperCase() || null,
      dependents: parseInt(val("pf_dependents"), 10) || 0,
      risk_tolerance: val("pf_risk_tolerance") || null,
      retirement_target_age: val("pf_retirement_target_age") ? parseInt(val("pf_retirement_target_age"), 10) : null,
      employer_match_pct: val("pf_employer_match_pct") ? parseFloat(val("pf_employer_match_pct")) : null,
      employer_match_limit_pct: val("pf_employer_match_limit_pct") ? parseFloat(val("pf_employer_match_limit_pct")) : null,
      contribution_limit_401k: val("pf_contribution_limit_401k") ? parseFloat(val("pf_contribution_limit_401k")) : null,
      hsa_eligible: document.getElementById("pf_hsa_eligible").checked,
      contribution_limit_hsa: val("pf_contribution_limit_hsa") ? parseFloat(val("pf_contribution_limit_hsa")) : null,
      ss_wage_base: val("pf_ss_wage_base") ? parseFloat(val("pf_ss_wage_base")) : null,
      fed_withholding_pct: val("pf_fed_withholding_pct") ? parseFloat(val("pf_fed_withholding_pct")) : null,
      state_withholding_pct: val("pf_state_withholding_pct") ? parseFloat(val("pf_state_withholding_pct")) : null,
      supplemental_fed_withholding_pct: val("pf_supplemental_fed_withholding_pct") ? parseFloat(val("pf_supplemental_fed_withholding_pct")) : null,
      supplemental_state_withholding_pct: val("pf_supplemental_state_withholding_pct") ? parseFloat(val("pf_supplemental_state_withholding_pct")) : null,
      qualified_dividend_rate: val("pf_qualified_dividend_rate") ? parseFloat(val("pf_qualified_dividend_rate")) : null,
      notes: val("pf_notes") || null,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await sb.from("profile").upsert(payload, { onConflict: "user_id" }).select().single();
    if (error) { toast(`Save failed: ${error.message}`, true); return; }
    state.profile = data;
    toast("Profile saved.");
    renderTab();
  };
}

// ───────────────────────────── subscriptions tab ─────────────────────────────

const SUB_FREQUENCIES = {
  weekly: { label: "Weekly", perYear: 52 },
  biweekly: { label: "Biweekly", perYear: 26 },
  monthly: { label: "Monthly", perYear: 12 },
  quarterly: { label: "Quarterly", perYear: 4 },
  semiannual: { label: "Semi-annual", perYear: 2 },
  annual: { label: "Annual", perYear: 1 },
};
function subMonthlyEquiv(s) {
  return (Number(s.amount) * (SUB_FREQUENCIES[s.frequency]?.perYear ?? 12)) / 12;
}
function subAnnualEquiv(s) {
  return Number(s.amount) * (SUB_FREQUENCIES[s.frequency]?.perYear ?? 12);
}
// A subscription-detection pass over imported transactions: group by a normalized
// vendor key, keep groups with 3+ hits, a consistent charge amount, and a gap between
// charges that lines up with one of the frequencies above. Essentials (rent, groceries,
// gas, tax, debt payoff, income, etc.) are excluded by category name/kind so the list
// stays to actual recurring services, not everyday spending.
const SUBSCRIPTION_EXCLUDE_CATEGORY_NAMES = new Set([
  "rent", "utilities & phone", "credit card payment", "gas & transportation", "groceries",
  "estimated tax payments", "investment contributions", "auto loan payoff", "fees & other",
]);
function normalizeVendor(desc) {
  return (desc || "").toLowerCase().replace(/\d+/g, " ").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 3).join(" ");
}
function mostCommonValue(arr) {
  const counts = {};
  for (const v of arr) { if (v == null) continue; counts[v] = (counts[v] || 0) + 1; }
  let best = null, bestN = 0;
  for (const [k, n] of Object.entries(counts)) if (n > bestN) { best = k; bestN = n; }
  return best;
}
function detectSubscriptionCandidates() {
  const existingKeys = new Set(state.subscriptions.filter((s) => !s.is_archived).map((s) => normalizeVendor(s.name)));
  const groups = {};
  for (const t of state.transactions) {
    if (Number(t.amount) >= 0) continue;
    const cat = state.categories.find((c) => c.id === t.category_id);
    if (cat && (cat.kind === "income" || SUBSCRIPTION_EXCLUDE_CATEGORY_NAMES.has(cat.name.toLowerCase()))) continue;
    const key = normalizeVendor(t.description);
    if (!key) continue;
    (groups[key] ??= []).push(t);
  }
  const candidates = [];
  for (const [key, txns] of Object.entries(groups)) {
    if (txns.length < 3 || existingKeys.has(key)) continue;
    const amounts = txns.map((t) => Math.abs(Number(t.amount)));
    const avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const maxDev = Math.max(...amounts.map((a) => Math.abs(a - avg)));
    if (maxDev > Math.max(2, avg * 0.08)) continue;
    const dates = txns.map((t) => t.txn_date).sort();
    const gaps = [];
    for (let i = 1; i < dates.length; i++) gaps.push((new Date(dates[i]) - new Date(dates[i - 1])) / 86400000);
    const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    let frequency = null;
    if (avgGap >= 5 && avgGap <= 10) frequency = "weekly";
    else if (avgGap >= 11 && avgGap <= 18) frequency = "biweekly";
    else if (avgGap >= 25 && avgGap <= 35) frequency = "monthly";
    else if (avgGap >= 80 && avgGap <= 100) frequency = "quarterly";
    else if (avgGap >= 170 && avgGap <= 200) frequency = "semiannual";
    if (!frequency) continue;
    candidates.push({
      key,
      name: key.replace(/\b\w/g, (c) => c.toUpperCase()),
      amount: Math.round(avg * 100) / 100,
      frequency,
      count: txns.length,
      lastDate: dates[dates.length - 1],
      category_id: mostCommonValue(txns.map((t) => t.category_id)) || null,
      account_id: mostCommonValue(txns.map((t) => t.account_id)) || null,
    });
  }
  candidates.sort((a, b) => b.count - a.count);
  return candidates;
}
function renderSubscriptions() {
  const ym = state.month;
  const taxCtx = buildIncomeTaxCtx();
  const expenseCats = state.categories.filter((c) => !c.is_archived && c.kind === "expense");
  const essentialCats = expenseCats.filter((c) => c.is_necessity === true);
  const optionalCats = expenseCats.filter((c) => c.is_necessity === false);
  const sumForMonth = (list) => list.reduce((acc, c) => {
    acc.planned += categoryPlannedForMonth(c, ym, taxCtx).amount;
    acc.actual += -categoryActual(c.id, ym);
    return acc;
  }, { planned: 0, actual: 0 });
  const essentialSum = sumForMonth(essentialCats);
  const optionalSum = sumForMonth(optionalCats);
  const essentialVariance = essentialSum.planned - essentialSum.actual;
  const optionalVariance = optionalSum.planned - optionalSum.actual;

  const optionalIds = new Set(optionalCats.map((c) => c.id));
  const optionalTxns = state.transactions.filter((t) => t.month === ym && optionalIds.has(t.category_id));
  const vendorGroups = {};
  for (const t of optionalTxns) {
    const key = normalizeVendor(t.description) || "other";
    const g = (vendorGroups[key] ??= { key, label: key.replace(/\b\w/g, (ch) => ch.toUpperCase()), total: 0, count: 0 });
    g.total += -t.amount;
    g.count += 1;
  }
  const classifyOptions = state.categories.filter((c) => !c.is_archived && c.kind === "expense")
    .map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  const vendorRows = Object.values(vendorGroups).sort((a, b) => b.total - a.total).map((v) => `<tr>
    <td>${esc(v.label)}</td>
    <td class="muted">${v.count}x</td>
    <td class="num ${v.total >= 0 ? "" : "good"}">${fmtMoney(v.total)}</td>
    <td><select class="vendor-classify" data-vendor-key="${esc(v.key)}">
      <option value="" selected disabled>Classify…</option>
      ${classifyOptions}
    </select></td>
  </tr>`).join("");

  const subs = state.subscriptions.filter((s) => !s.is_archived);
  const active = subs.filter((s) => s.status === "active");
  const totalMonthly = active.reduce((sum, s) => sum + subMonthlyEquiv(s), 0);
  const totalAnnual = active.reduce((sum, s) => sum + subAnnualEquiv(s), 0);
  const rows = subs.map((s) => {
    const cat = state.categories.find((c) => c.id === s.category_id);
    const acc = state.accounts.find((a) => a.id === s.account_id);
    return `<tr>
      <td><input class="cell" data-table="subscriptions" data-id="${s.id}" data-field="name" value="${esc(s.name)}" /></td>
      <td class="num"><input class="cell num-input" data-table="subscriptions" data-id="${s.id}" data-field="amount" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${s.amount}" /></td>
      <td><select class="cell" data-table="subscriptions" data-id="${s.id}" data-field="frequency">
        ${Object.entries(SUB_FREQUENCIES).map(([k, v]) => `<option value="${k}" ${s.frequency === k ? "selected" : ""}>${v.label}</option>`).join("")}
      </select></td>
      <td class="num">${fmtMoney(subMonthlyEquiv(s))}</td>
      <td><input class="cell" data-table="subscriptions" data-id="${s.id}" data-field="next_renewal_date" type="date" value="${s.next_renewal_date || ""}" /></td>
      <td><select class="cell" data-table="subscriptions" data-id="${s.id}" data-field="account_id" data-cast="nullable">
        <option value="">(unset)</option>
        ${state.accounts.filter((a) => !a.is_archived).map((a) => `<option value="${a.id}" ${a.id === s.account_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
      </select></td>
      <td><select class="cell" data-table="subscriptions" data-id="${s.id}" data-field="category_id" data-cast="nullable">
        <option value="">(none)</option>
        ${state.categories.filter((c) => !c.is_archived && c.kind === "expense").map((c) => `<option value="${c.id}" ${c.id === s.category_id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
      </select></td>
      <td><select class="cell" data-table="subscriptions" data-id="${s.id}" data-field="status">
        ${["active", "paused", "cancelled"].map((v) => `<option value="${v}" ${s.status === v ? "selected" : ""}>${v}</option>`).join("")}
      </select></td>
      <td class="row-actions"><button class="icon-btn" data-archive-sub="${s.id}" title="Delete">&#128465;</button></td>
    </tr>`;
  }).join("");
  const candidates = detectSubscriptionCandidates();
  const candidateRows = candidates.map((c, i) => `<tr>
    <td>${esc(c.name)}</td>
    <td class="num">${fmtMoney(c.amount)}</td>
    <td>${SUB_FREQUENCIES[c.frequency].label}</td>
    <td class="muted">${c.count}x seen, last ${c.lastDate}</td>
    <td><button class="btn secondary" data-add-candidate="${i}">+ Add</button></td>
  </tr>`).join("");
  return `
  <div class="card">
    <div class="toolbar"><h2>Expenses — ${monthLabel(ym)}</h2>${monthPickerHTML("exp")}</div>
    <p class="muted" style="margin-top:-4px;">Essential vs. optional breakdown uses whatever's tagged Essential/Optional on the Budget tab. Vendor totals below come from your reconciled transactions for this month — import that month's data on Reconcile first to see real numbers here.</p>
  </div>
  <div class="grid-3">
    <div class="card"><div class="stat"><div class="label">Essential — Planned</div><div class="value">${fmtMoney(essentialSum.planned)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Essential — Actual</div><div class="value">${fmtMoney(essentialSum.actual)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Essential — Variance</div><div class="value ${essentialVariance >= 0 ? "good" : "bad"}">${fmtMoney(essentialVariance)}</div></div></div>
  </div>
  <div class="grid-3">
    <div class="card"><div class="stat"><div class="label">Other Expenses — Planned</div><div class="value">${fmtMoney(optionalSum.planned)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Other Expenses — Actual</div><div class="value">${fmtMoney(optionalSum.actual)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Other Expenses — Variance</div><div class="value ${optionalVariance >= 0 ? "good" : "bad"}">${fmtMoney(optionalVariance)}</div></div></div>
  </div>
  <div class="card">
    <h2>What's in "Other Expenses" this month <small>grouped by merchant, from your actual imported transactions</small></h2>
    <p class="muted" style="margin-top:-6px;">Classify a vendor once and every transaction from it (any month) moves to that category, and the vendor's name is remembered as an auto-match keyword there — so future imports categorize it automatically.</p>
    <table><thead><tr><th>Vendor</th><th>Count</th><th class="num">Spent</th><th>Classify</th></tr></thead>
    <tbody>${vendorRows || `<tr><td colspan="4" class="empty-hint">No optional-expense transactions imported for ${monthLabel(ym)} yet.</td></tr>`}</tbody></table>
  </div>
  <div class="grid-3">
    <div class="card"><div class="stat"><div class="label">Active subscriptions</div><div class="value">${active.length}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Monthly cost</div><div class="value">${fmtMoney(totalMonthly)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Annual cost</div><div class="value">${fmtMoney(totalAnnual)}</div></div></div>
  </div>
  <div class="card">
    <h2>Subscriptions &amp; memberships</h2>
    <table><thead><tr><th>Name</th><th class="num">Amount</th><th>Frequency</th><th class="num">≈ Monthly</th><th>Next renewal</th><th>Billed to</th><th>Category</th><th>Status</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="9" class="empty-hint">No subscriptions yet.</td></tr>`}</tbody></table>
    <button class="btn secondary" id="addSub" style="margin-top:8px;">+ Add subscription</button>
  </div>
  <div class="card">
    <h2>Detected from your transactions <small>recurring charges found in imported transactions that aren't tracked above yet</small></h2>
    <table><thead><tr><th>Vendor</th><th class="num">Amount</th><th>Frequency</th><th></th><th></th></tr></thead>
    <tbody>${candidateRows || `<tr><td colspan="5" class="empty-hint">No new recurring charges detected.</td></tr>`}</tbody></table>
  </div>`;
}
function wireSubscriptions() {
  wireMonthPicker("exp");
  document.querySelectorAll("select.vendor-classify").forEach((sel) => {
    sel.onchange = async () => {
      const key = sel.dataset.vendorKey;
      const categoryId = sel.value;
      if (!categoryId) return;
      const matchIds = state.transactions.filter((t) => (normalizeVendor(t.description) || "other") === key).map((t) => t.id);
      if (!(await bulkUpdateRows("transactions", matchIds, { category_id: categoryId }))) return;
      for (const t of state.transactions) if (matchIds.includes(t.id)) t.category_id = categoryId;
      const cat = state.categories.find((c) => c.id === categoryId);
      if (cat && !(cat.keywords || []).includes(key)) {
        const newKeywords = [...(cat.keywords || []), key];
        if (await updateRow("budget_categories", categoryId, { keywords: newKeywords })) cat.keywords = newKeywords;
      }
      toast(`Classified as ${cat ? cat.name : "selected category"} — ${matchIds.length} transaction(s) updated, future imports will match "${key}" automatically.`);
      renderTab();
    };
  });
  document.getElementById("addSub").onclick = async () => {
    const r = await insertRow("subscriptions", { name: "New subscription", amount: 0, frequency: "monthly", sort_order: state.subscriptions.length });
    if (r) { state.subscriptions.push(r); renderTab(); }
  };
  document.querySelectorAll("[data-archive-sub]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.archiveSub;
    if (await updateRow("subscriptions", id, { is_archived: true })) {
      const s = state.subscriptions.find((x) => x.id === id); if (s) s.is_archived = true;
      renderTab();
    }
  });
  const candidates = detectSubscriptionCandidates();
  document.querySelectorAll("[data-add-candidate]").forEach((b) => b.onclick = async () => {
    const c = candidates[+b.dataset.addCandidate];
    if (!c) return;
    const r = await insertRow("subscriptions", {
      name: c.name, amount: c.amount, frequency: c.frequency,
      category_id: c.category_id, account_id: c.account_id, sort_order: state.subscriptions.length,
    });
    if (r) { state.subscriptions.push(r); toast(`Added ${c.name}.`); renderTab(); }
  });
  wireAutosave();
}

// ───────────────────────────── assets tab ─────────────────────────────

const ASSET_TYPES = {
  stock: "Individual stock",
  etf_fund: "ETF / mutual fund",
  crypto: "Crypto",
  private_equity: "Private equity",
  llc_k1: "LLC / K-1 stake",
  real_estate: "Real estate",
  other: "Other",
};
function renderAssets() {
  const assets = state.assets.filter((a) => !a.is_archived);
  const total = assets.reduce((sum, a) => sum + Number(a.current_value || 0), 0);
  const totalCost = assets.reduce((sum, a) => sum + Number(a.cost_basis || 0), 0);
  const gain = total - totalCost;
  const byType = {};
  for (const a of assets) byType[a.type] = (byType[a.type] || 0) + Number(a.current_value || 0);
  const typeEntries = Object.entries(byType).filter(([, v]) => v > 0);
  const rows = assets.map((a) => {
    const linkedSrc = state.incomeSources.find((s) => s.id === a.linked_income_source_id);
    const assetGain = Number(a.current_value || 0) - Number(a.cost_basis || 0);
    return `<tr>
      <td><input class="cell" data-table="assets" data-id="${a.id}" data-field="name" value="${esc(a.name)}" /></td>
      <td><select class="cell" data-table="assets" data-id="${a.id}" data-field="type">
        ${Object.entries(ASSET_TYPES).map(([k, v]) => `<option value="${k}" ${a.type === k ? "selected" : ""}>${v}</option>`).join("")}
      </select></td>
      <td><input class="cell" data-table="assets" data-id="${a.id}" data-field="ticker" value="${esc(a.ticker || "")}" placeholder="—" style="width:70px" /></td>
      <td class="num"><input class="cell num-input" data-table="assets" data-id="${a.id}" data-field="quantity" data-cast="number" type="text" inputmode="decimal" step="0.000001" value="${a.quantity ?? ""}" placeholder="—" style="width:80px" /></td>
      <td class="num"><input class="cell num-input" data-table="assets" data-id="${a.id}" data-field="cost_basis" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${a.cost_basis ?? ""}" placeholder="—" /></td>
      <td class="num"><input class="cell num-input" data-table="assets" data-id="${a.id}" data-field="current_value" data-cast="number" type="text" inputmode="decimal" step="0.01" value="${a.current_value}" /></td>
      <td class="num" style="color:var(--${assetGain >= 0 ? "good" : "bad"})">${a.cost_basis ? fmtMoney(assetGain) : "—"}</td>
      <td><input class="cell" data-table="assets" data-id="${a.id}" data-field="last_updated" type="date" value="${a.last_updated || ""}" /></td>
      <td><select class="cell" data-table="assets" data-id="${a.id}" data-field="linked_income_source_id" data-cast="nullable">
        <option value="">(none)</option>
        ${state.incomeSources.filter((s) => !s.is_archived).map((s) => `<option value="${s.id}" ${s.id === a.linked_income_source_id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}
      </select></td>
      <td class="row-actions"><button class="icon-btn" data-archive-asset="${a.id}" title="Delete">&#128465;</button></td>
    </tr>`;
  }).join("");
  return `
  <div class="grid-3">
    <div class="card"><div class="stat"><div class="label">Total value</div><div class="value">${fmtMoney(total)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Total cost basis</div><div class="value">${fmtMoney(totalCost)}</div></div></div>
    <div class="card"><div class="stat"><div class="label">Unrealized gain/loss</div><div class="value ${gain >= 0 ? "good" : "bad"}">${fmtMoney(gain)}</div></div></div>
  </div>
  <div class="card">
    <h2>Mix by type</h2>
    ${typeEntries.length ? `<div class="chart-wrap"><canvas id="assetMixChart"></canvas></div>` : `<div class="empty-hint">Add an asset to see the mix.</div>`}
  </div>
  <div class="card">
    <h2>Stocks &amp; private investments <small>counted toward Net Worth on the Dashboard</small></h2>
    <table><thead><tr><th>Name</th><th>Type</th><th>Ticker</th><th class="num">Qty</th><th class="num">Cost basis</th><th class="num">Current value</th><th class="num">Gain/loss</th><th>Last updated</th><th>Linked income</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="10" class="empty-hint">No assets yet.</td></tr>`}</tbody></table>
    <button class="btn secondary" id="addAsset" style="margin-top:8px;">+ Add asset</button>
  </div>`;
}
function wireAssets() {
  document.getElementById("addAsset").onclick = async () => {
    const r = await insertRow("assets", { name: "New asset", type: "stock", current_value: 0, sort_order: state.assets.length });
    if (r) { state.assets.push(r); renderTab(); }
  };
  document.querySelectorAll("[data-archive-asset]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.archiveAsset;
    if (await updateRow("assets", id, { is_archived: true })) {
      const a = state.assets.find((x) => x.id === id); if (a) a.is_archived = true;
      renderTab();
    }
  });
  wireAutosave();
  const assets = state.assets.filter((a) => !a.is_archived);
  const byType = {};
  for (const a of assets) byType[a.type] = (byType[a.type] || 0) + Number(a.current_value || 0);
  const typeEntries = Object.entries(byType).filter(([, v]) => v > 0);
  if (typeEntries.length) {
    const ctx = document.getElementById("assetMixChart");
    state.charts.assetMix = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels: typeEntries.map(([k]) => ASSET_TYPES[k] || k),
        datasets: [{ data: typeEntries.map(([, v]) => v), backgroundColor: palette(typeEntries.length) }],
      },
      options: { plugins: { legend: { position: "bottom", labels: { color: fgColor() } } } },
    });
  }
}

// ───────────────────────────── visuals tab (Sankey cash flow) ─────────────────────────────

// Hand-rolled Sankey renderer (no chart library has one built in): nodeDefs are
// {id, label, column}, linkDefs are {source, target, value}. One global px/$
// scale is used everywhere so a ribbon's width stays consistent end to end.
function sankeySVG(nodeDefs, linkDefs, opts = {}) {
  const width = opts.width || 900;
  const height = opts.height || 460;
  const nodeW = 16;
  const nodePad = 12;
  const margin = 14;
  const colIds = [...new Set(nodeDefs.map((n) => n.column))].sort((a, b) => a - b);
  const colX = {};
  colIds.forEach((c, i) => { colX[c] = margin + (i * (width - margin * 2 - nodeW)) / Math.max(1, colIds.length - 1); });

  const nodes = nodeDefs.map((n) => ({ ...n, inVal: 0, outVal: 0 }));
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const links = linkDefs.filter((l) => l.value > 0.004 && byId[l.source] && byId[l.target]);
  for (const l of links) { byId[l.source].outVal += l.value; byId[l.target].inVal += l.value; }
  for (const n of nodes) n.value = Math.max(n.inVal, n.outVal);
  const liveNodes = nodes.filter((n) => n.value > 0.004);
  const liveSet = new Set(liveNodes);

  const byCol = {};
  for (const n of liveNodes) (byCol[n.column] ??= []).push(n);

  const usableH = height - margin * 2;
  let scale = Infinity;
  for (const list of Object.values(byCol)) {
    const total = list.reduce((s, n) => s + n.value, 0);
    const gaps = (list.length - 1) * nodePad;
    if (total > 0) scale = Math.min(scale, (usableH - gaps) / total);
  }
  if (!isFinite(scale) || scale <= 0) scale = 1;

  for (const [col, list] of Object.entries(byCol)) {
    const total = list.reduce((s, n) => s + n.value, 0);
    const totalH = total * scale + (list.length - 1) * nodePad;
    let y = margin + (usableH - totalH) / 2;
    for (const n of list) {
      n.x = colX[col]; n.y = y; n.h = Math.max(2, n.value * scale);
      n.outCursor = y; n.inCursor = y;
      y += n.h + nodePad;
    }
  }

  const colors = palette(8);
  const colorMap = {}; let colorI = 0;
  const colorFor = (id) => (colorMap[id] ??= colors[colorI++ % colors.length]);

  const lastCol = colIds[colIds.length - 1];
  const haloStyle = "paint-order:stroke;stroke:var(--surface);stroke-width:3px;stroke-linejoin:round;";
  const nodeMarkup = liveNodes.map((n) => {
    const isLast = n.column === lastCol;
    const tx = isLast ? n.x - 8 : n.x + nodeW + 8;
    const anchor = isLast ? "end" : "start";
    return `
    <rect x="${n.x}" y="${n.y}" width="${nodeW}" height="${n.h}" rx="3" fill="${colorFor(n.id)}" />
    <text x="${tx}" y="${n.y + n.h / 2 - 5}" font-size="12" fill="var(--text)" text-anchor="${anchor}" style="${haloStyle}">${esc(n.label)}</text>
    <text x="${tx}" y="${n.y + n.h / 2 + 11}" font-size="11" fill="var(--text-dim)" text-anchor="${anchor}" style="${haloStyle}">${fmtMoney(n.value)}</text>`;
  }).join("");

  const linkMarkup = links.map((l) => {
    const s = byId[l.source], t = byId[l.target];
    if (!liveSet.has(s) || !liveSet.has(t)) return "";
    const h = l.value * scale;
    const sx = s.x + nodeW, sy0 = s.outCursor, sy1 = sy0 + h;
    const tx = t.x, ty0 = t.inCursor, ty1 = ty0 + h;
    s.outCursor += h; t.inCursor += h;
    const midX = (sx + tx) / 2;
    const d = `M${sx},${sy0} C${midX},${sy0} ${midX},${ty0} ${tx},${ty0} L${tx},${ty1} C${midX},${ty1} ${midX},${sy1} ${sx},${sy1} Z`;
    return `<path d="${d}" fill="${colorFor(l.source)}" fill-opacity="0.32" />`;
  }).join("");

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" style="max-width:100%;">${linkMarkup}${nodeMarkup}</svg>`;
}

function renderVisuals() {
  const ym = state.month;
  const mode = state.visualsMode || "actual";
  const taxCtx = buildIncomeTaxCtx();
  const incomeCats = state.categories.filter((c) => !c.is_archived && c.kind === "income");
  const essentialCats = state.categories.filter((c) => !c.is_archived && c.kind === "expense" && c.is_necessity === true);
  // Anything not explicitly marked Essential (including never-tagged categories) is swept
  // into "Other expenses" here — the diagram only has room for a simple 3-way split.
  const optionalCats = state.categories.filter((c) => !c.is_archived && c.kind === "expense" && c.is_necessity !== true);

  const amountFor = (c) => {
    if (mode === "planned") return categoryPlannedForMonth(c, ym, taxCtx).amount;
    const actualRaw = categoryActual(c.id, ym);
    return c.kind === "expense" ? -actualRaw : actualRaw;
  };

  // Planned mode can trace each linked income source back to its gross pay and show
  // where 401k/HSA deductions and payroll withholding actually go — actual mode can't
  // (a bank deposit is already net; nothing withholds money that never hit the bank).
  let incomeNodes, incomeLinks, totalIncome, ded401kTotal = 0, dedOtherTotal = 0, withheldTotal = 0, taxReserveTotal = 0;
  if (mode === "planned") {
    const allRows = state.incomeSources.filter((s) => !s.is_archived);
    const profile = state.profile || {};
    incomeNodes = []; incomeLinks = []; totalIncome = 0;
    for (const c of incomeCats) {
      const src = c.linked_income_source_id ? state.incomeSources.find((s) => s.id === c.linked_income_source_id && !s.is_archived) : null;
      if (src) {
        const b = plannedIncomeBreakdownForMonth(src, ym, taxCtx);
        if (b.gross <= 0.004) continue;
        incomeNodes.push({ id: `inc_${c.id}`, label: c.name, column: 0 });
        if (b.ded401k > 0.004) { incomeLinks.push({ source: `inc_${c.id}`, target: "ded401k", value: b.ded401k }); ded401kTotal += b.ded401k; }
        if (b.dedOther > 0.004) { incomeLinks.push({ source: `inc_${c.id}`, target: "dedother", value: b.dedOther }); dedOtherTotal += b.dedOther; }
        if (b.withheld > 0.004) { incomeLinks.push({ source: `inc_${c.id}`, target: "withheld", value: b.withheld }); withheldTotal += b.withheld; }
        // Nothing is withheld on K1/self-employment/dividend income — set aside this
        // month's estimated share of what it'll owe before it ever reaches take-home,
        // so "leftover to allocate" doesn't suggest investing money that's really owed.
        const reserve = src.treatment === "w2" ? 0 : Math.min(b.net, Math.max(0, monthlyTaxReserve(src, b.net, taxCtx, profile, allRows)));
        if (reserve > 0.004) { incomeLinks.push({ source: `inc_${c.id}`, target: "taxreserve", value: reserve }); taxReserveTotal += reserve; }
        const keep = b.net - reserve;
        if (keep > 0.004) { incomeLinks.push({ source: `inc_${c.id}`, target: "total", value: keep }); totalIncome += keep; }
      } else {
        const v = Math.max(0, amountFor(c));
        if (v <= 0.004) continue;
        incomeNodes.push({ id: `inc_${c.id}`, label: c.name, column: 0 });
        incomeLinks.push({ source: `inc_${c.id}`, target: "total", value: v });
        totalIncome += v;
      }
    }
  } else {
    const incomeFlows = incomeCats.map((c) => ({ id: `inc_${c.id}`, label: c.name, value: Math.max(0, amountFor(c)) })).filter((f) => f.value > 0.004);
    incomeNodes = incomeFlows.map((f) => ({ id: f.id, label: f.label, column: 0 }));
    incomeLinks = incomeFlows.map((f) => ({ source: f.id, target: "total", value: f.value }));
    totalIncome = incomeFlows.reduce((s, f) => s + f.value, 0);
  }
  const essentialTotal = essentialCats.reduce((s, c) => s + Math.max(0, amountFor(c)), 0);
  const optionalTotal = optionalCats.reduce((s, c) => s + Math.max(0, amountFor(c)), 0);
  const leftover = Math.max(0, totalIncome - essentialTotal - optionalTotal);
  const { breakdown } = computeAllocation(leftover);
  const allocated = Object.values(breakdown).reduce((s, v) => s + v, 0);
  const unallocated = Math.max(0, leftover - allocated);

  const nodeDefs = [
    ...incomeNodes,
    ...(ded401kTotal > 0.004 ? [{ id: "ded401k", label: "401k contributions", column: 1 }] : []),
    ...(dedOtherTotal > 0.004 ? [{ id: "dedother", label: "HSA / other deductions", column: 1 }] : []),
    ...(withheldTotal > 0.004 ? [{ id: "withheld", label: "Taxes withheld", column: 1 }] : []),
    ...(taxReserveTotal > 0.004 ? [{ id: "taxreserve", label: "Tax reserve (est., not yet withheld)", column: 1 }] : []),
    { id: "total", label: mode === "planned" ? "Take-home pay" : "Total income", column: 1 },
    { id: "essential", label: "Essential expenses", column: 2 },
    { id: "optional", label: "Other expenses", column: 2 },
    { id: "leftover", label: "Leftover to allocate", column: 2 },
    ...Object.keys(breakdown).map((accId) => ({ id: `acc_${accId}`, label: (state.accounts.find((a) => a.id === accId) || {}).name || "Account", column: 3 })),
    ...(unallocated > 0.5 ? [{ id: "unalloc", label: "Unallocated", column: 3 }] : []),
  ];
  const linkDefs = [
    ...incomeLinks,
    { source: "total", target: "essential", value: essentialTotal },
    { source: "total", target: "optional", value: optionalTotal },
    { source: "total", target: "leftover", value: leftover },
    ...Object.entries(breakdown).map(([accId, amt]) => ({ source: "leftover", target: `acc_${accId}`, value: amt })),
    ...(unallocated > 0.5 ? [{ source: "leftover", target: "unalloc", value: unallocated }] : []),
  ];
  const hasData = totalIncome > 0.004 || ded401kTotal > 0.004 || withheldTotal > 0.004 || taxReserveTotal > 0.004;

  return `
  <div class="card">
    <div class="toolbar"><h2>Cash flow — ${monthLabel(ym)}</h2>${monthPickerHTML("vis")}</div>
    <div style="display:flex;gap:8px;margin-top:4px;">
      <button class="btn ${mode === "actual" ? "" : "secondary"}" id="visModeActual">Actual</button>
      <button class="btn ${mode === "planned" ? "" : "secondary"}" id="visModePlanned">Planned (zero-based)</button>
    </div>
    <p class="muted" style="margin-top:8px;">${mode === "planned"
      ? "This month's budgeted plan, traced from gross pay through 401k/HSA deductions, payroll withholding, and an estimated tax reserve for K-1/self-employment/dividend income (nobody withholds that automatically, so this carves out this year's blended rate before it counts as spendable) down to take-home, expenses, and the leftover split across accounts by the allocation rules below. For a specific one-off payment instead of this month's average, use the Taxes tab's lump-sum calculator."
      : "This month's real transactions — import them on Reconcile first to see real numbers here. A bank deposit is already net, so gross pay and withholding can't be shown in this mode."}</p>
  </div>
  <div class="card">
    ${hasData ? sankeySVG(nodeDefs, linkDefs, { width: 900, height: 480 }) : `<div class="empty-hint">No ${mode === "planned" ? "planned budget" : "reconciled transactions"} for ${monthLabel(ym)} yet.</div>`}
  </div>
  ${allocationRulesAndRunCardHTML()}`;
}
function wireVisuals() {
  wireMonthPicker("vis");
  document.getElementById("visModeActual").onclick = () => { state.visualsMode = "actual"; renderTab(); };
  document.getElementById("visModePlanned").onclick = () => { state.visualsMode = "planned"; renderTab(); };
  wireAllocationRulesAndRunCard();
}

// ───────────────────────────── boot ─────────────────────────────

async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  state.user = session ? session.user : null;
  if (state.user) await loadAll();
  render();
  sb.auth.onAuthStateChange(async (event, session) => {
    const wasLoggedIn = !!state.user;
    state.user = session ? session.user : null;
    if (state.user && !wasLoggedIn) { await loadAll(); render(); }
    else if (!state.user && wasLoggedIn) render();
  });
}
boot();
