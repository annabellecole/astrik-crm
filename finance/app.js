// Astrik Studio finance dashboard.
// Signs in with Supabase Auth (publishable key only) and calls the finance Edge Function
// with the user's session token. It never talks to finance tables directly.
"use strict";

const CFG = window.FINANCE_CONFIG;
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.publishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const gbp = (p) => {
  if (p === null || p === undefined || p === "" || Number.isNaN(Number(p))) return '<span class="unknown">unknown</span>';
  const n = Number(p), a = Math.abs(n);
  return (n < 0 ? "-£" : "£") + Math.floor(a / 100).toLocaleString("en-GB") + "." + String(a % 100).padStart(2, "0");
};
const gbpText = (p) => gbp(p).replace(/<[^>]+>/g, "");
const uk = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : '<span class="unknown">unknown</span>');
const when = (t) => (t ? new Date(t).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" }) : '<span class="unknown">never</span>');
const uuid = () => crypto.randomUUID();
const toPence = (s) => { const m = String(s ?? "").replace(/[£,\s]/g, ""); if (!/^-?\d+(\.\d{1,2})?$/.test(m)) return null; const [w, f = ""] = m.replace("-", "").split("."); const p = Number(w) * 100 + Number((f + "00").slice(0, 2)); return m.startsWith("-") ? -p : p; };

const STATUS_TAG = { paid: "good", overdue: "bad", part_paid: "warn", unpaid: "", void: "", draft: "", written_off: "", removed_in_zoho: "bad" };
const STATUS_TEXT = { paid: "Paid", overdue: "Overdue", part_paid: "Part paid", unpaid: "Unpaid", void: "Void", draft: "Draft in Zoho", written_off: "Written off", removed_in_zoho: "Removed in Zoho" };
const statusTag = (s) => `<span class="tag ${STATUS_TAG[s] ?? ""}">${esc(STATUS_TEXT[s] ?? s ?? "unknown")}</span>`;

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
async function api(action, input = {}, { write = false } = {}) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { showLogin(); throw new Error("Please sign in."); }
  const body = write ? { ...input, idempotency_key: input.idempotency_key ?? uuid() } : input;
  const res = await fetch(`${CFG.functionUrl}/api/${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({ ok: false, error: { message: `The finance server returned ${res.status}.` } }));
  if (!j.ok) {
    const err = new Error(j.error?.message ?? "Something went wrong.");
    err.code = j.error?.code; err.detail = j.error?.detail;
    throw err;
  }
  return j.data;
}

function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast" + (isError ? " error" : "");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add("hidden"), isError ? 9000 : 5000);
}

async function run(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(typeof okMsg === "function" ? okMsg(r) : okMsg); return r; }
  catch (e) { toast(e.message, true); throw e; }
}

function download(filename, text, mime) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function period() {
  const p = $("#period").value;
  return p === "custom" ? { period: "custom", from: $("#from").value, to: $("#to").value } : { period: p };
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
function showLogin() { $("#login").classList.remove("hidden"); $("#app").classList.add("hidden"); }
function showApp() { $("#login").classList.add("hidden"); $("#app").classList.remove("hidden"); }

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (!f.get("password")) { $("#login-msg").textContent = "Enter your password, or use the email link."; return; }
  const { error } = await sb.auth.signInWithPassword({ email: f.get("email"), password: f.get("password") });
  $("#login-msg").textContent = error ? `Couldn't sign in: ${error.message}` : "";
  if (!error) start();
});
$("#magic-link").addEventListener("click", async () => {
  const email = $("#login-form [name=email]").value;
  if (!email) { $("#login-msg").textContent = "Enter your email first."; return; }
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
  $("#login-msg").textContent = error ? `Couldn't send the link: ${error.message}` : "Check your email for the sign-in link.";
});
$("#sign-out").addEventListener("click", async () => { await sb.auth.signOut(); showLogin(); });

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------
const RENDER = {};
let current = "overview";
const charts = {};
let ORG = null;

function selectTab(name) {
  if (!RENDER[name]) name = "overview";
  current = name;
  $$(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === name)));
  $$(".view").forEach((v) => v.classList.toggle("hidden", v.dataset.view !== name));
  $("#period-bar").classList.toggle("hidden", !["overview", "expenses", "invoices"].includes(name));
  if (location.hash.slice(1) !== name) history.replaceState(null, "", "#" + name);
  refresh();
}
function refresh() {
  const v = $(`.view[data-view="${current}"]`);
  RENDER[current](v).catch((e) => { v.innerHTML = `<div class="banner error">${esc(e.message)}</div>`; });
}
$$(".tab").forEach((t) => t.addEventListener("click", () => selectTab(t.dataset.tab)));
$("#period").addEventListener("change", () => {
  $$(".custom-date").forEach((l) => l.classList.toggle("hidden", $("#period").value !== "custom"));
  if ($("#period").value !== "custom") refresh();
});
["#from", "#to"].forEach((s) => $(s).addEventListener("change", () => { if ($("#from").value && $("#to").value) refresh(); }));

function chart(id, cfg) {
  if (charts[id]) charts[id].destroy();
  const el = document.getElementById(id);
  if (!el) return;
  Chart.defaults.color = "#aaa696";
  Chart.defaults.font.family = "Inter, system-ui, sans-serif";
  charts[id] = new Chart(el, cfg);
}
const gridColor = "rgba(233,229,213,0.08)";
const poundsTick = (v) => "£" + Number(v).toLocaleString("en-GB");
const tooltipMoney = { callbacks: { label: (c) => `${c.dataset.label}: ${gbpText(Math.round(c.raw * 100))}` } };

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------
RENDER.overview = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const p = period();
  const [s, prof, owed, fc] = await Promise.all([
    api("finance_summary", p), api("profit_report", { ...p, group_by: "month" }), api("money_owed"), api("cashflow_forecast", { days: 90 }),
  ]);
  const f = s.figures, tp = f.tax_pot ?? {}, cash = s.cash_position ?? {};
  const warnings = (f.warnings ?? []).map((w) => (typeof w === "string" ? w : w.message ?? JSON.stringify(w)));
  v.innerHTML = `
    <h1 class="headline">${esc(s.period.label[0].toUpperCase() + s.period.label.slice(1))}</h1>
    <p class="lede">${uk(s.period.from)} to ${uk(s.period.to)}, ${esc(f.basis)} basis. Last sync: ${s.last_sync ? `${esc(s.last_sync.status)} ${when(s.last_sync.started_at)}` : "Zoho has not been synced yet."}</p>
    ${warnings.length ? `<div class="banner">${warnings.map(esc).join("<br>")}</div>` : ""}
    <div class="heroes">
      <div class="hero"><span class="k">Invoiced</span><span class="v">${gbp(f.invoiced_pence)}</span><span class="d">Invoices dated in this period</span></div>
      <div class="hero"><span class="k">Received</span><span class="v">${gbp(f.received_pence)}</span><span class="d">Payments recorded in Zoho</span></div>
      <div class="hero"><span class="k">Costs</span><span class="v">${gbp(f.expenses_pence)}</span><span class="d">Business costs (transfers, drawings and personal excluded)</span></div>
      <div class="hero accent"><span class="k">Profit (actual)</span><span class="v">${gbp(f.profit_pence)}</span><span class="d">${f.margin === null || f.margin === undefined ? "Margin unknown" : `Margin ${(Number(f.margin) * 100).toFixed(1)}%`}</span></div>
      <div class="hero"><span class="k">Owed to you now</span><span class="v">${gbp(f.owed_pence)}</span><span class="d">${owed.count} unpaid invoice${owed.count === 1 ? "" : "s"}</span></div>
      <div class="hero ${Number(f.overdue_pence) > 0 ? "alert" : ""}"><span class="k">Overdue</span><span class="v">${gbp(f.overdue_pence)}</span><span class="d">${esc(f.overdue_count ?? 0)} invoice(s) past due</span></div>
      <div class="hero"><span class="k">Tax pot (estimate)</span><span class="v">${gbp(tp.estimated_pence)}</span><span class="d">${esc(tp.pct)}% of profit. Set aside so far ${gbp(tp.set_aside_pence)}. Estimate only.</span></div>
      <div class="hero"><span class="k">Cash position (estimated)</span><span class="v">${cash.status === "missing" ? '<span class="unknown">unknown</span>' : gbp(cash.estimated_balance_pence)}</span><span class="d">${cash.status === "missing" ? 'Add an opening balance in <a href="#settings">Settings</a> to see this.' : "Opening balance plus money in, less costs, since " + uk(cash.opening_balance_date)}</span></div>
    </div>
    <div class="grid2">
      <div class="card"><div class="card-head"><h2>Money in and costs by month</h2><p class="note">Actuals from Zoho. Received is cash in; costs exclude transfers, drawings and personal items.</p></div><div class="chart"><canvas id="ch-monthly"></canvas></div>
        <details><summary>Show as a table</summary><div class="scroll-x"><table><tr><th>Month</th><th class="num">Invoiced</th><th class="num">Received</th><th class="num">Costs</th><th class="num">Profit</th></tr>
        ${prof.rows.map((r) => `<tr><td>${esc(r.period)}</td><td class="num">${gbp(r.invoiced_pence)}</td><td class="num">${gbp(r.received_pence)}</td><td class="num">${gbp(r.expenses_pence)}</td><td class="num">${gbp(r.profit_pence)}</td></tr>`).join("")}</table></div></details></div>
      <div class="card"><div class="card-head"><h2>Next 30, 60 and 90 days</h2><p class="note">Confirmed = real Zoho records. Expected = real but timing uncertain. Forecast = your assumptions.</p></div>
        <div class="scroll-x"><table><tr><th>Window</th><th>Certainty</th><th class="num">Money in</th><th class="num">Money out</th></tr>
        ${fc.windows.map((w) => ["confirmed", "expected", "forecast"].map((c, i) => `<tr><td>${i === 0 ? `${w.days} days` : ""}</td><td>${c}</td><td class="num">${esc(w[c].money_in)}</td><td class="num">${esc(w[c].money_out)}</td></tr>`).join("")).join("")}</table></div>
        <p class="note">${esc(fc.note)}</p></div>
    </div>
    <div class="card"><div class="card-head"><h2>Who owes you</h2></div>${invoiceTable(owed.invoices)}</div>`;
  chart("ch-monthly", {
    type: "bar",
    data: {
      labels: prof.rows.map((r) => r.period),
      datasets: [
        { label: "Received", data: prof.rows.map((r) => r.received_pence / 100), backgroundColor: "#7fa653", borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: "start", maxBarThickness: 28 },
        { label: "Costs", data: prof.rows.map((r) => r.expenses_pence / 100), backgroundColor: "#5b8fd6", borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: "start", maxBarThickness: 28 },
      ],
    },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { position: "top", align: "start", labels: { boxWidth: 12, boxHeight: 12 } }, tooltip: tooltipMoney },
      scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor }, ticks: { callback: poundsTick } } } },
  });
  bindInvoiceRows(v);
};

function invoiceTable(rows) {
  if (!rows.length) return `<p class="note">None.</p>`;
  return `<div class="scroll-x"><table><tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Due</th><th>Status</th><th class="num">Total</th><th class="num">Still owed</th></tr>
    ${rows.map((r) => `<tr class="clickable" data-invoice="${esc(r.zoho_id)}"><td>${esc(r.invoice_number)}</td><td>${esc(r.customer)}</td><td>${esc(r.date)}</td><td>${esc(r.due_date)}</td><td>${statusTag(r.status)}${r.days_overdue ? ` <span class="note">${esc(r.days_overdue)} days</span>` : ""}</td><td class="num">${esc(r.total)}</td><td class="num">${esc(r.still_owed)}</td></tr>`).join("")}</table></div>`;
}
function bindInvoiceRows(v) {
  $$("[data-invoice]", v).forEach((tr) => tr.addEventListener("click", () => showRecord("invoice", tr.dataset.invoice)));
}

async function showRecord(entity, id) {
  const d = await run(() => api("get_record", { entity, id }));
  const body = $("#detail-body");
  if (entity === "invoice") {
    const i = d.invoice;
    body.innerHTML = `<h2>Invoice ${esc(i.invoice_number)}</h2>
      <dl class="kv"><dt>Customer</dt><dd>${esc(i.customer)}</dd><dt>Date</dt><dd>${esc(i.date)}</dd><dt>Due</dt><dd>${esc(i.due_date)}</dd><dt>Status</dt><dd>${statusTag(i.status)}</dd><dt>Total</dt><dd>${esc(i.total)}</dd><dt>Still owed</dt><dd>${esc(i.still_owed)}</dd><dt>Zoho ID</dt><dd>${esc(i.zoho_id)}</dd><dt>Last synced</dt><dd>${when(i.last_synced)}</dd></dl>
      <h3 style="margin-top:14px">Lines</h3>${d.lines.length ? `<table><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr>${d.lines.map((l) => `<tr><td>${esc(l.item_name ?? "")} ${esc(l.description ?? "")}</td><td class="num">${esc(l.quantity ?? "")}</td><td class="num">${gbp(l.rate_pence)}</td><td class="num">${gbp(l.amount_pence)}</td></tr>`).join("")}</table>` : `<p class="note">Line items not fetched yet (they arrive over the next syncs).</p>`}
      <h3 style="margin-top:14px">Payments</h3>${d.payments.length ? `<table>${d.payments.map((p) => `<tr><td>${uk(p.payment_date)}</td><td>${esc(p.payment_mode ?? "")}</td><td class="num">${gbp(p.amount_pence)}</td></tr>`).join("")}</table>` : `<p class="note">None recorded.</p>`}
      <h3 style="margin-top:14px">History from Zoho</h3><table>${d.history.map((h) => `<tr><td>${esc(h.change)}</td><td>${when(h.changed_at)}</td></tr>`).join("")}</table>
      <details><summary>Raw Zoho record</summary><pre class="raw">${esc(JSON.stringify(d.raw_zoho, null, 1))}</pre></details>`;
  } else {
    body.innerHTML = `<h2>${esc(entity[0].toUpperCase() + entity.slice(1))}</h2><pre class="raw">${esc(JSON.stringify(d, null, 1))}</pre>`;
  }
  $("#detail").showModal();
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------
RENDER.invoices = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const p = period();
  const [list, prof, cust] = await Promise.all([
    api("search_records", { entity: "invoices", from: p.period === "custom" ? p.from : undefined, to: p.period === "custom" ? p.to : undefined, limit: 500 }),
    api("finance_summary", p), api("customer_profitability", p),
  ]);
  v.innerHTML = `
    <div class="toolbar"><label>Filter <input id="inv-filter" placeholder="Invoice, customer or status"></label>
      <button class="btn" id="inv-export">Export invoices (CSV)</button></div>
    <div class="card"><div class="card-head"><h2>All invoices</h2><p class="note">Click a row for lines, payments and Zoho history.</p></div><div id="inv-table">${invoiceTable(list.rows)}</div></div>
    <div class="card"><div class="card-head"><h2>Client profitability</h2><p class="note">${esc(cust.note)}</p></div>
      <div class="scroll-x"><table><tr><th>Client</th><th class="num">Invoiced</th><th class="num">Received</th><th class="num">Linked costs</th></tr>
      ${cust.rows.map((r) => `<tr><td>${esc(r.customer)}</td><td class="num">${esc(r.invoiced)}</td><td class="num">${esc(r.received)}</td><td class="num">${esc(r.linked_costs)}</td></tr>`).join("") || `<tr><td colspan="4" class="note">No invoices in this period.</td></tr>`}</table></div></div>
    ${draftForms(["invoice", "payment"])}`;
  bindInvoiceRows(v);
  $("#inv-filter").addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    $$("#inv-table tr[data-invoice]").forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? "" : "none"; });
  });
  $("#inv-export").addEventListener("click", () => exportCsv("invoices"));
  bindDraftForms(v);
  void prof;
};

async function exportCsv(report) {
  const r = await run(() => api("export_report", { report, ...period() }), (r) => `Exported ${r.rows} rows.`);
  download(r.filename, r.csv, "text/csv");
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------
RENDER.expenses = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const p = period();
  const [cats, bva, list] = await Promise.all([
    api("expenses_by_category", p), api("budget_vs_actual", p),
    api("search_records", { entity: "expenses", from: p.period === "custom" ? p.from : undefined, to: p.period === "custom" ? p.to : undefined, limit: 500 }),
  ]);
  const byCat = new Map();
  for (const r of cats.rows) {
    const k = r.category; const c = byCat.get(k) ?? { category: k, treatment: r.treatment, counts: r.counts_in_profit, total: 0 };
    c.total += Number(r.total); byCat.set(k, c);
  }
  const catRows = [...byCat.values()].sort((a, b) => b.total - a.total);
  const counted = catRows.filter((c) => c.counts !== false);
  v.innerHTML = `
    <div class="grid2">
      <div class="card"><div class="card-head"><h2>Costs by category</h2><p class="note">Business costs only. Transfers, drawings and personal items are listed in the table but not charted.</p></div>
        <div class="chart tall"><canvas id="ch-cats"></canvas></div>
        <details><summary>Show as a table</summary><table><tr><th>Category</th><th>Treatment</th><th class="num">Total</th></tr>${catRows.map((c) => `<tr><td>${esc(c.category)}</td><td>${esc(c.treatment)}${c.counts === false ? ' <span class="tag">not in profit</span>' : ""}</td><td class="num">${gbp(c.total)}</td></tr>`).join("")}</table></details></div>
      <div class="card"><div class="card-head"><h2>Budget against actual</h2><p class="note">Set budgets in Settings.</p></div>
        ${bva.rows.length ? `<table><tr><th>Category</th><th class="num">Budget</th><th class="num">Actual</th><th class="num">Left</th></tr>${bva.rows.map((r) => `<tr><td>${esc(r.category)}</td><td class="num">${esc(r.budget)}</td><td class="num">${esc(r.actual)}</td><td class="num">${esc(r.difference)} ${r.over_budget ? '<span class="tag bad">over</span>' : ""}</td></tr>`).join("")}</table>` : `<p class="note">No budgets or costs in this period.</p>`}</div>
    </div>
    <div class="card"><div class="toolbar" style="justify-content:space-between"><h2>Expenses</h2><span><input id="exp-filter" placeholder="Filter"> <button class="btn" id="exp-export">Export expenses (CSV)</button></span></div>
      <div class="scroll-x"><table id="exp-table"><tr><th>Date</th><th>Supplier</th><th>Category</th><th>Treatment</th><th>Description</th><th class="num">Amount</th><th>Receipt</th></tr>
      ${list.rows.map((r) => `<tr class="clickable" data-expense="${esc(r.zoho_id)}"><td>${uk(r.expense_date)}</td><td>${esc(r.vendor_name ?? "")}</td><td>${esc(r.account_name ?? "")}</td><td>${r.treatment ? esc(r.treatment) : '<span class="tag warn">unclassified</span>'}</td><td>${esc(r.description ?? "")}</td><td class="num">${gbp(r.amount_pence)}</td><td>${r.has_receipt ? "yes" : '<span class="unknown">no</span>'}</td></tr>`).join("") || `<tr><td colspan="7" class="note">No expenses in this period.</td></tr>`}</table></div></div>
    ${draftForms(["expense"])}`;
  chart("ch-cats", {
    type: "bar",
    data: { labels: counted.map((c) => c.category), datasets: [{ label: "Costs", data: counted.map((c) => c.total / 100), backgroundColor: "#5b8fd6", borderRadius: { topRight: 4, bottomRight: 4 }, borderSkipped: "start", maxBarThickness: 22 }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: tooltipMoney }, scales: { x: { grid: { color: gridColor }, ticks: { callback: poundsTick } }, y: { grid: { display: false } } } },
  });
  $$("[data-expense]", v).forEach((tr) => tr.addEventListener("click", () => showRecord("expense", tr.dataset.expense)));
  $("#exp-filter").addEventListener("input", (e) => { const q = e.target.value.toLowerCase(); $$("#exp-table tr[data-expense]").forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(q) ? "" : "none"; }); });
  $("#exp-export").addEventListener("click", () => exportCsv("expenses"));
  bindDraftForms(v);
};

// ---------------------------------------------------------------------------
// Draft forms (all create drafts only; nothing goes to Zoho until approved)
// ---------------------------------------------------------------------------
function draftForms(kinds) {
  const forms = {
    expense: `<form class="card draft-form" data-kind="expense"><h2>New expense draft</h2><p class="note">Saved as a draft for your approval. Nothing is sent to Zoho until you approve it.</p>
      <div class="form-grid"><label>Supplier <input name="supplier" required></label><label>Date <input type="date" name="date" required></label><label>Amount (£) <input name="amount" inputmode="decimal" required placeholder="12.50"></label><label>Category <input name="category" required list="cat-list"></label><label>Description <input name="description"></label><label>Reference <input name="reference"></label><label>Receipt <input type="file" name="receipt" accept="image/*,application/pdf"></label></div>
      <datalist id="cat-list"></datalist><div class="toolbar" style="margin-top:10px"><button class="btn primary">Prepare draft</button></div></form>`,
    invoice: `<form class="card draft-form" data-kind="invoice"><h2>New invoice draft</h2><p class="note">When approved, it is created in Zoho as a draft invoice and is never emailed automatically.</p>
      <div class="form-grid"><label>Customer (as in Zoho) <input name="customer" required></label><label>Invoice date <input type="date" name="date" required></label><label>Due date (optional) <input type="date" name="due_date"></label><label>Reference <input name="reference"></label></div>
      <table class="lines-table"><tr><th>Description</th><th>Qty</th><th>Price (£)</th></tr>${[0, 1, 2].map((i) => `<tr><td><input name="ld${i}"></td><td><input name="lq${i}" value="1" inputmode="decimal"></td><td><input name="lr${i}" inputmode="decimal"></td></tr>`).join("")}</table>
      <div class="toolbar" style="margin-top:10px"><button class="btn primary">Prepare draft</button></div></form>`,
    payment: `<form class="card draft-form" data-kind="payment"><h2>Record a payment received</h2><p class="note">Records a payment you have already received. It does not take or move money.</p>
      <div class="form-grid"><label>Invoice number <input name="invoice_number" required></label><label>Date received <input type="date" name="date" required></label><label>Amount (£) <input name="amount" inputmode="decimal" required></label><label>How paid <select name="payment_mode"><option>Bank Transfer</option><option>Card</option><option>Cash</option><option>Cheque</option><option>Other</option></select></label><label>Reference <input name="reference"></label></div>
      <div class="toolbar" style="margin-top:10px"><button class="btn primary">Prepare draft</button></div></form>`,
  };
  return kinds.map((k) => forms[k]).join("");
}

function bindDraftForms(v) {
  const dl = $("#cat-list", v);
  if (dl) api("get_settings").then((s) => { dl.innerHTML = s.categories.map((c) => `<option value="${esc(c.name)}">`).join(""); }).catch(() => {});
  $$(".draft-form", v).forEach((form) => form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const kind = form.dataset.kind;
    const input = {};
    for (const [k, val] of f.entries()) if (typeof val === "string" && val.trim() && !/^l[dqr]\d$/.test(k)) input[k] = val.trim();
    if (kind === "invoice") {
      input.lines = [0, 1, 2].map((i) => ({ description: f.get(`ld${i}`), quantity: Number(f.get(`lq${i}`) || 1), rate: f.get(`lr${i}`) })).filter((l) => l.description && l.rate);
    }
    if (kind === "expense") {
      const file = f.get("receipt");
      if (file && file.size) {
        if (!ORG) ORG = (await api("get_settings")).settings.organisation_id;
        const path = `${ORG}/${uuid()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
        const up = await sb.storage.from("finance-receipts").upload(path, file, { contentType: file.type });
        if (up.error) { toast(`Receipt upload failed: ${up.error.message}`, true); return; }
        const reg = await run(() => api("register_receipt", { storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size }, { write: true }));
        input.receipt_attachment_id = reg.receipt_attachment_id;
      }
    }
    const action = { expense: "prepare_expense_draft", invoice: "prepare_invoice_draft", payment: "prepare_payment_draft" }[kind];
    const r = await run(() => api(action, input, { write: true }));
    if (r.status === "needs_clarification") { toast("Please check: " + r.questions.join(" "), true); return; }
    toast(`Draft saved: ${r.summary}${r.possible_duplicates?.length ? " Possible duplicates found; check before approving." : ""}`);
    form.reset();
    updateCounts();
  }));
}

// ---------------------------------------------------------------------------
// Forecast
// ---------------------------------------------------------------------------
RENDER.forecast = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const fc = await api("cashflow_forecast", { days: 90 });
  v.innerHTML = `
    <div class="card"><div class="card-head"><h2>Cash-flow forecast, next 90 days</h2><p class="note">${esc(fc.note)}</p></div>
      <div class="scroll-x"><table><tr><th>Window</th><th>Certainty</th><th class="num">Money in</th><th class="num">Money out</th></tr>
      ${fc.windows.map((w) => ["confirmed", "expected", "forecast"].map((c, i) => `<tr><td>${i === 0 ? `${w.days} days` : ""}</td><td>${c}: <span class="note">${esc(fc.labels[c])}</span></td><td class="num">${esc(w[c].money_in)}</td><td class="num">${esc(w[c].money_out)}</td></tr>`).join("")).join("")}</table></div></div>
    <div class="card"><div class="card-head"><h2>Items</h2></div>
      <div class="scroll-x"><table><tr><th>Date</th><th>Direction</th><th>Certainty</th><th>Description</th><th>Source</th><th class="num">Amount</th></tr>
      ${fc.items.map((i) => `<tr><td>${esc(i.date)}</td><td>${esc(i.direction)}</td><td><span class="tag ${i.certainty === "confirmed" ? "good" : i.certainty === "expected" ? "warn" : ""}">${esc(i.certainty)}</span></td><td>${esc(i.description ?? "")}</td><td>${esc(i.source ?? "")}</td><td class="num">${esc(i.amount)}</td></tr>`).join("") || `<tr><td colspan="6" class="note">Nothing in the next 90 days yet. Add recurring costs in Zoho, or forecast items in Settings.</td></tr>`}</table></div></div>`;
};

// ---------------------------------------------------------------------------
// Tax pot
// ---------------------------------------------------------------------------
RENDER.tax = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const t = await api("tax_pot");
  v.innerHTML = `
    <p class="disclaimer">${esc(t.label)}</p>
    <div class="heroes">
      <div class="hero"><span class="k">Profit so far (${esc(t.period.label)})</span><span class="v">${gbp(t.profit_so_far.pence)}</span></div>
      <div class="hero accent"><span class="k">Estimated tax at ${esc(t.tax_pot_pct)}%</span><span class="v">${gbp(t.estimated_tax.pence)}</span><span class="d">Estimate only</span></div>
      <div class="hero"><span class="k">Set aside</span><span class="v">${gbp(t.set_aside.pence)}</span></div>
      <div class="hero ${t.still_to_set_aside.pence > 0 ? "alert" : ""}"><span class="k">Still to set aside</span><span class="v">${gbp(t.still_to_set_aside.pence)}</span></div>
    </div>
    <div class="card"><h2>Tax pot records</h2><p class="note">Records only. Nothing here moves money or contacts HMRC.</p>
      <table><tr><th>Date</th><th>Type</th><th>Notes</th><th class="num">Amount</th></tr>${t.entries.map((e) => `<tr><td>${esc(e.date)}</td><td>${esc(e.kind.replace(/_/g, " "))}</td><td>${esc(e.notes ?? "")}</td><td class="num">${esc(e.amount)}</td></tr>`).join("") || `<tr><td colspan="4" class="note">None yet.</td></tr>`}</table>
      <form id="tax-form" class="form-grid"><label>Type <select name="kind"><option value="set_aside">Set aside</option><option value="paid_to_hmrc">Paid to HMRC</option><option value="released">Released</option></select></label><label>Date <input type="date" name="date" required></label><label>Amount (£) <input name="amount" required inputmode="decimal"></label><label>Notes <input name="notes"></label><label>&nbsp;<button class="btn primary">Record</button></label></form></div>`;
  $("#tax-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    await run(() => api("record_tax_reserve", f, { write: true }), (r) => r.message);
    refresh();
  });
};

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------
RENDER.drafts = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const status = v.dataset.status ?? "open";
  const d = await api("list_drafts", { status });
  v.innerHTML = `
    <div class="toolbar"><label>Show <select id="draft-status">${["open", "pending", "approved", "submitted", "rejected", "failed"].map((s) => `<option ${s === status ? "selected" : ""}>${s}</option>`).join("")}</select></label></div>
    <p class="note">Approving needs a clear confirmation. Drafts at or above your limit, voids and corrections also need the amount typed. If Zoho write access is off, approved drafts wait here.</p>
    <div>${d.drafts.map((x) => `
      <div class="draft" data-id="${esc(x.draft_id)}">
        <div class="toolbar" style="justify-content:space-between"><strong>${esc(x.summary)}</strong><span><span class="tag">${esc(x.kind)}</span> <span class="tag ${x.status === "failed" ? "bad" : x.status === "submitted" ? "good" : ""}">${esc(x.status)}</span></span></div>
        <div class="note">Draft ${esc(x.draft_id)} from ${esc(x.created_by)}, ${when(x.created_at)}${x.amount ? `, ${esc(x.amount)}` : ""}</div>
        ${x.warnings?.length ? `<ul>${x.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
        ${x.possible_duplicates?.length ? `<div class="banner" style="margin-top:8px">Possible duplicates: ${x.possible_duplicates.map((p) => esc(Object.values(p).filter(Boolean).join(", "))).join("<br>")}</div>` : ""}
        ${x.error ? `<div class="banner error" style="margin-top:8px">${esc(x.error)}</div>` : ""}
        ${["pending", "failed"].includes(x.status) ? `<div class="actions">
          ${x.needs_extra_confirmation ? `<label>Type the amount to confirm <input name="confirm_amount" placeholder="${esc((x.amount ?? "").replace("£", ""))}"></label>` : ""}
          ${x.possible_duplicates?.length ? `<label style="flex-direction:row;align-items:center"><input type="checkbox" name="not_dup"> This is not a duplicate</label>` : ""}
          <button class="btn primary" data-act="approve">Approve</button>
          <label>Reason (optional) <input name="reason"></label><button class="btn" data-act="reject">Reject</button></div>` : ""}
        ${x.status === "approved" ? `<div class="actions"><button class="btn primary" data-act="submit">Send to Zoho</button><button class="btn" data-act="reject">Reject</button></div>` : ""}
      </div>`).join("") || `<p class="note">No ${esc(status)} drafts.</p>`}</div>`;
  $("#draft-status").addEventListener("change", (e) => { v.dataset.status = e.target.value; refresh(); });
  $$(".draft [data-act]", v).forEach((b) => b.addEventListener("click", async () => {
    const box = b.closest(".draft"), id = box.dataset.id, act = b.dataset.act;
    if (act === "approve") {
      const summary = box.querySelector("strong").textContent;
      if (!confirm(`Approve this draft?\n\n${summary}`)) return;
      const input = { draft_id: id, user_confirmation: "Approved in the finance dashboard" };
      const ca = box.querySelector("[name=confirm_amount]"); if (ca) input.confirm_amount = ca.value;
      const nd = box.querySelector("[name=not_dup]"); if (nd) input.confirm_not_duplicate = nd.checked;
      await run(() => api("approve_draft", input, { write: true }), (r) => r.message);
    } else if (act === "reject") {
      await run(() => api("reject_draft", { draft_id: id, reason: box.querySelector("[name=reason]")?.value || undefined }, { write: true }), (r) => r.message);
    } else if (act === "submit") {
      if (!confirm("Send this approved draft to Zoho now?")) return;
      await run(() => api("submit_approved_draft", { draft_id: id }, { write: true }), (r) => r.message);
    }
    refresh(); updateCounts();
  }));
};

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
RENDER.records = async (v) => {
  if (!v.innerHTML) {
    v.innerHTML = `<div class="toolbar"><label>Look in <select id="s-entity"><option>invoices</option><option>expenses</option><option>payments</option><option>customers</option><option>drafts</option><option value="audit">audit log</option></select></label>
      <label>Search <input id="s-q" placeholder="Name, number, description..."></label><label>From <input type="date" id="s-from"></label><label>To <input type="date" id="s-to"></label><button class="btn primary" id="s-go">Search</button></div><div id="s-out" class="card" style="margin-top:12px"><p class="note">Search across everything mirrored from Zoho, your drafts and the audit log.</p></div>`;
    $("#s-go").addEventListener("click", doSearch);
    $("#s-q").addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });
  }
};
async function doSearch() {
  const entity = $("#s-entity").value;
  const r = await run(() => api("search_records", { entity, query: $("#s-q").value, from: $("#s-from").value || undefined, to: $("#s-to").value || undefined, limit: 200 }));
  const out = $("#s-out");
  if (entity === "invoices") { out.innerHTML = invoiceTable(r.rows); bindInvoiceRows(out); return; }
  if (!r.rows.length) { out.innerHTML = `<p class="note">Nothing found.</p>`; return; }
  const cols = Object.keys(r.rows[0]).filter((k) => !["id"].includes(k));
  out.innerHTML = `<div class="scroll-x"><table><tr>${cols.map((c) => `<th>${esc(c.replace(/_/g, " "))}</th>`).join("")}</tr>${r.rows.map((row) => `<tr>${cols.map((c) => {
    const val = row[c];
    if (c.endsWith("_pence")) return `<td class="num">${gbp(val)}</td>`;
    if (/_date$/.test(c)) return `<td>${uk(val)}</td>`;
    if (/_at$/.test(c)) return `<td>${when(val)}</td>`;
    return `<td>${esc(val ?? "")}</td>`;
  }).join("")}</tr>`).join("")}</table></div>`;
}

// ---------------------------------------------------------------------------
// Sync and review
// ---------------------------------------------------------------------------
RENDER.sync = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const s = await api("sync_status");
  const z = s.zoho;
  v.innerHTML = `
    <div class="card"><h2>Zoho connection</h2>
      <dl class="kv"><dt>Status</dt><dd>${esc(z?.status ?? "not connected")}</dd><dt>Organisation ID</dt><dd>${esc(z?.zoho_org_id ?? "")}</dd><dt>Write access</dt><dd>${z?.write_enabled ? "on" : "off (read-only)"}</dd><dt>Connected</dt><dd>${when(z?.connected_at)}</dd></dl>
      ${z?.last_error ? `<div class="banner error">${esc(z.last_error)}</div>` : ""}
      <p class="note">Automatic sync runs every 6 hours once Zoho is connected. You can also press Sync now at the top.</p></div>
    <div class="card"><h2>To review (${s.open_review_items.length})</h2>
      ${s.open_review_items.map((i) => `<div class="draft" data-issue="${esc(i.id)}"><div><span class="tag ${i.severity === "error" ? "bad" : i.severity === "review" ? "warn" : ""}">${esc(i.severity)}</span> ${esc(i.message)}</div><div class="note">${esc(i.entity)}${i.zoho_id ? ` ${esc(i.zoho_id)}` : ""}, ${when(i.created_at)}</div>
        <div class="actions"><label>What did you do? <input name="resolution" placeholder="e.g. Checked in Zoho, fine"></label><button class="btn small">Mark as dealt with</button></div></div>`).join("") || `<p class="note">Nothing to review.</p>`}</div>
    <div class="card"><h2>Recent syncs</h2><table><tr><th>Started</th><th>Trigger</th><th>Status</th><th>Result</th></tr>
      ${s.runs.map((r) => `<tr><td>${when(r.started_at)}</td><td>${esc(r.trigger)}</td><td><span class="tag ${r.status === "succeeded" ? "good" : r.status === "failed" ? "bad" : "warn"}">${esc(r.status)}</span></td><td>${esc(r.message ?? "")}</td></tr>`).join("") || `<tr><td colspan="4" class="note">No syncs yet.</td></tr>`}</table></div>`;
  $$("[data-issue] button", v).forEach((b) => b.addEventListener("click", async () => {
    const box = b.closest("[data-issue]");
    const resolution = box.querySelector("[name=resolution]").value || "Reviewed";
    await run(() => api("resolve_review_item", { id: box.dataset.issue, resolution }, { write: true }), "Marked as dealt with.");
    refresh(); updateCounts();
  }));
};

$("#sync-now").addEventListener("click", async () => {
  const b = $("#sync-now"); b.disabled = true; b.textContent = "Syncing...";
  try { await run(() => api("sync_now", {}, { write: true }), (r) => r.message); refresh(); updateCounts(); }
  finally { b.disabled = false; b.textContent = "Sync now"; }
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
RENDER.settings = async (v) => {
  v.innerHTML = `<p class="note">Loading...</p>`;
  const d = await api("get_settings");
  const s = d.settings; ORG = s.organisation_id;
  const z = d.zoho;
  const params = new URLSearchParams(location.search);
  v.innerHTML = `
    ${params.get("zoho") === "connected" ? `<div class="banner">Zoho connected. Press Sync now to pull your records.</div>` : ""}
    ${params.get("zoho") === "error" ? `<div class="banner error">${esc(params.get("message") ?? "Zoho connection failed.")}</div>` : ""}
    <div class="card"><h2>Business settings</h2><p class="note">These decide how figures are reported. Ask your accountant if unsure.</p>
      <form id="settings-form" class="form-grid">
        <label>Legal structure <select name="legal_structure">${["sole_trader", "limited_company", "partnership", "other"].map((o) => `<option ${s.legal_structure === o ? "selected" : ""} value="${o}">${o.replace(/_/g, " ")}</option>`).join("")}</select></label>
        <label>VAT registered <select name="vat_registered"><option value="false" ${!s.vat_registered ? "selected" : ""}>No</option><option value="true" ${s.vat_registered ? "selected" : ""}>Yes</option></select></label>
        <label>VAT scheme <select name="vat_scheme">${["none", "standard", "flat_rate", "cash_accounting", "annual_accounting"].map((o) => `<option ${s.vat_scheme === o ? "selected" : ""} value="${o}">${o.replace(/_/g, " ")}</option>`).join("")}</select></label>
        <label>Accounting basis <select name="accounting_basis"><option value="cash" ${s.accounting_basis === "cash" ? "selected" : ""}>Cash</option><option value="accrual" ${s.accounting_basis === "accrual" ? "selected" : ""}>Accrual (invoice)</option></select></label>
        <label>Tax pot % (estimate) <input name="tax_pot_pct" value="${esc(s.tax_pot_pct)}" inputmode="decimal"></label>
        <label>Extra confirmation at or above (£) <input name="approval_threshold" value="${esc((s.approval_threshold_pence / 100).toFixed(2))}" inputmode="decimal"></label>
        <label>Default payment terms (days) <input name="default_payment_terms_days" value="${esc(s.default_payment_terms_days)}" inputmode="numeric"></label>
        <label>Track other income separately <select name="track_other_income"><option value="false" ${!s.track_other_income ? "selected" : ""}>No</option><option value="true" ${s.track_other_income ? "selected" : ""}>Yes</option></select></label>
        <label>&nbsp;<button class="btn primary">Save settings</button></label>
      </form>
      <p class="note">Financial year starts ${esc(s.financial_year_start_day)}/${esc(s.financial_year_start_month)} (UK tax year).</p></div>

    <div class="card"><h2>Opening balance</h2><p class="note">Your Monzo Business balance on a given date. Needed for the estimated cash position.</p>
      <form id="ob-form" class="form-grid"><label>Balance (£) <input name="amount" value="${s.opening_balance_pence === null ? "" : (s.opening_balance_pence / 100).toFixed(2)}" required inputmode="decimal"></label><label>On date <input type="date" name="date" value="${esc(s.opening_balance_date ?? "")}" required></label><label>&nbsp;<button class="btn primary">Save opening balance</button></label></form></div>

    <div class="card"><h2>Categories</h2><p class="note">How each Zoho expense category counts in reports. Confirm each one.</p>
      <table><tr><th>Category</th><th>Treatment</th><th>Confirmed</th><th></th></tr>${d.categories.map((c) => `<tr data-cat="${esc(c.id)}"><td>${esc(c.name)}</td><td><select>${["allowable", "partly_allowable", "not_allowable", "transfer", "drawings", "personal", "refund"].map((o) => `<option ${c.treatment === o ? "selected" : ""} value="${o}">${o.replace(/_/g, " ")}</option>`).join("")}</select></td><td>${c.classification_confirmed ? '<span class="tag good">yes</span>' : '<span class="tag warn">automatic guess</span>'}</td><td><button class="btn small">Save</button></td></tr>`).join("") || `<tr><td colspan="4" class="note">Categories appear after the first Zoho sync.</td></tr>`}</table></div>

    <div class="grid2">
      <div class="card"><h2>Targets</h2><table><tr><th>Metric</th><th>Period</th><th class="num">Target</th><th></th></tr>${d.targets.map((t) => `<tr><td>${esc(t.metric)}</td><td>${uk(t.period_start)} to ${uk(t.period_end)}</td><td class="num">${t.amount_pence !== null ? gbp(t.amount_pence) : esc(t.value)}</td><td><button class="btn small" data-del-target="${esc(t.id)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="4" class="note">None yet.</td></tr>`}</table>
        <form id="target-form" class="form-grid"><label>Metric <select name="metric"><option>revenue</option><option>profit</option><option>expenses</option><option value="margin_pct">margin %</option><option>clients</option></select></label><label>From <input type="date" name="period_start" required></label><label>To <input type="date" name="period_end" required></label><label>Amount (£) or value <input name="amount" required></label><label>&nbsp;<button class="btn primary">Add target</button></label></form></div>
      <div class="card"><h2>Budgets</h2><table><tr><th>Category</th><th>Month</th><th class="num">Budget</th></tr>${d.budgets.map((b) => `<tr><td>${esc(b.category)}</td><td>${esc(String(b.month).slice(0, 7))}</td><td class="num">${gbp(b.amount_pence)}</td></tr>`).join("") || `<tr><td colspan="3" class="note">None yet.</td></tr>`}</table>
        <form id="budget-form" class="form-grid"><label>Category <select name="category">${d.categories.map((c) => `<option>${esc(c.name)}</option>`).join("")}</select></label><label>Month <input type="month" name="month" required></label><label>Amount (£) <input name="amount" required inputmode="decimal"></label><label>&nbsp;<button class="btn primary">Save budget</button></label></form></div>
    </div>

    <div class="card"><h2>Forecast assumptions</h2><p class="note">Income or costs you expect that are not in Zoho yet. Shown as "forecast" or "expected", never as actuals.</p>
      <table><tr><th>Name</th><th>Kind</th><th>Frequency</th><th>From</th><th>Certainty</th><th class="num">Amount</th></tr>${d.forecast_items.map((f) => `<tr><td>${esc(f.name)}${f.active ? "" : ' <span class="tag">inactive</span>'}</td><td>${esc(f.kind)}</td><td>${esc(f.frequency)}</td><td>${uk(f.start_date)}${f.end_date ? ` to ${uk(f.end_date)}` : ""}</td><td>${esc(f.certainty)}</td><td class="num">${gbp(f.amount_pence)}</td></tr>`).join("") || `<tr><td colspan="6" class="note">None yet.</td></tr>`}</table>
      <form id="fc-form" class="form-grid"><label>Name <input name="name" required></label><label>Kind <select name="kind"><option value="cost">Cost</option><option value="income">Income</option></select></label><label>Amount (£) <input name="amount" required inputmode="decimal"></label><label>Frequency <select name="frequency"><option>monthly</option><option>once</option><option>weekly</option><option>quarterly</option><option>annually</option></select></label><label>Start <input type="date" name="start_date" required></label><label>End (optional) <input type="date" name="end_date"></label><label>Certainty <select name="certainty"><option>forecast</option><option>expected</option><option>confirmed</option></select></label><label>&nbsp;<button class="btn primary">Add</button></label></form></div>

    <div class="card"><h2>Zoho</h2>
      <dl class="kv"><dt>Status</dt><dd>${esc(z?.status ?? "not connected")}</dd><dt>Permissions</dt><dd>${z?.write_enabled ? "read and create/update (no delete)" : "read-only"}</dd></dl>
      <div class="toolbar" style="margin-top:10px">
        <button class="btn primary" id="zoho-connect">${z?.status === "connected" ? "Reconnect Zoho (read-only)" : "Connect Zoho (read-only)"}</button>
        ${z?.write_enabled ? `<button class="btn" id="zoho-write-off">Switch off write access</button>` : `<button class="btn" id="zoho-write-on">Allow approved drafts to be sent to Zoho</button>`}
        ${z?.status === "connected" ? `<button class="btn ghost" id="zoho-disconnect">Disconnect</button>` : ""}
      </div></div>

    <div class="card"><h2>Assistant access (Claude, ChatGPT)</h2><p class="note">Each assistant gets its own key or sign-in, which you can limit or revoke here. Keys are stored only as a hash.</p>
      <table><tr><th>Name</th><th>Type</th><th>Permissions</th><th>Last used</th><th>Status</th><th></th></tr>${d.api_clients.map((c) => `<tr data-client="${esc(c.id)}"><td>${esc(c.name)}</td><td>${esc(c.source)} ${c.key_prefix ? `<span class="note">${esc(c.key_prefix)}...</span>` : '<span class="note">OAuth</span>'}</td>
        <td>${c.revoked_at ? esc(c.scopes.join(", ")) : `<div class="checks">${["read", "draft", "approve", "settings", "sync", "export"].map((sc) => `<label><input type="checkbox" value="${sc}" ${c.scopes.includes(sc) ? "checked" : ""}> ${sc}</label>`).join("")}</div>`}</td>
        <td>${when(c.last_used_at)}</td><td>${c.revoked_at ? '<span class="tag">revoked</span>' : c.enabled ? '<span class="tag good">on</span>' : '<span class="tag">off</span>'}</td>
        <td>${c.revoked_at ? "" : `<button class="btn small" data-act="save">Save</button> <button class="btn small" data-act="revoke">Revoke</button>`}</td></tr>`).join("") || `<tr><td colspan="6" class="note">None yet.</td></tr>`}</table>
      <form id="key-form" class="form-grid"><label>Name <input name="name" required placeholder="Claude (Annabelle)"></label><label>For <select name="source"><option value="claude">Claude</option><option value="chatgpt">ChatGPT</option><option value="other">Other</option></select></label>
        <div class="checks">${["read", "draft", "approve", "settings", "sync", "export"].map((sc) => `<label><input type="checkbox" name="scope" value="${sc}" ${["read", "draft"].includes(sc) ? "checked" : ""}> ${sc}</label>`).join("")}</div>
        <label>&nbsp;<button class="btn primary">Create key</button></label></form>
      <div id="new-key"></div></div>

    <div class="card"><h2>Export and backup</h2><div class="toolbar">${["invoices", "expenses", "payments", "profit_by_month", "audit_log"].map((r) => `<button class="btn" data-export="${r}">${r.replace(/_/g, " ")} (CSV)</button>`).join("")}<button class="btn primary" id="backup">Full backup (JSON)</button></div><p class="note">CSV exports use the period selected on the Overview tab.</p></div>`;

  const confirmWords = "Confirmed in the finance dashboard";
  $("#settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const thr = toPence(f.approval_threshold);
    if (thr === null) { toast("The extra-confirmation limit must be an amount like 500.00.", true); return; }
    const changes = { legal_structure: f.legal_structure, vat_registered: f.vat_registered === "true", vat_scheme: f.vat_scheme, accounting_basis: f.accounting_basis, tax_pot_pct: Number(f.tax_pot_pct), approval_threshold_pence: thr, default_payment_terms_days: Number(f.default_payment_terms_days), track_other_income: f.track_other_income === "true" };
    await run(() => api("update_settings", { changes, user_confirmation: confirmWords }, { write: true }), "Settings saved.");
  });
  $("#ob-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await run(() => api("set_opening_balance", { ...Object.fromEntries(new FormData(e.target)), user_confirmation: confirmWords }, { write: true }), (r) => r.message);
  });
  $$("[data-cat] button", v).forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr");
    await run(() => api("classify_category", { id: tr.dataset.cat, treatment: tr.querySelector("select").value, user_confirmation: confirmWords }, { write: true }), (r) => r.message);
    refresh();
  }));
  $("#target-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const input = { metric: f.metric, period_start: f.period_start, period_end: f.period_end, user_confirmation: confirmWords };
    if (["revenue", "profit", "expenses"].includes(f.metric)) input.amount = f.amount; else input.value = Number(f.amount);
    await run(() => api("save_target", input, { write: true }), "Target saved."); refresh();
  });
  $$("[data-del-target]", v).forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Delete this target?")) return;
    await run(() => api("delete_target", { id: b.dataset.delTarget, user_confirmation: confirmWords }, { write: true }), "Target deleted."); refresh();
  }));
  $("#budget-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await run(() => api("save_budget", { ...Object.fromEntries(new FormData(e.target)), user_confirmation: confirmWords }, { write: true }), (r) => r.message); refresh();
  });
  $("#fc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries([...new FormData(e.target)].filter(([, val]) => val !== ""));
    await run(() => api("save_forecast_item", { ...f, user_confirmation: confirmWords }, { write: true }), "Forecast item saved."); refresh();
  });
  $("#zoho-connect").addEventListener("click", async () => {
    const r = await run(() => api("zoho_connect_url", { write: false }));
    location.href = r.url;
  });
  $("#zoho-write-on")?.addEventListener("click", async () => {
    if (!confirm("This asks Zoho for permission to CREATE and UPDATE invoices, expenses and payments (never delete). Approved drafts can then be sent to Zoho. Continue?")) return;
    const r = await run(() => api("zoho_connect_url", { write: true, confirm_enable_write: true }));
    location.href = r.url;
  });
  $("#zoho-write-off")?.addEventListener("click", async () => { await run(() => api("zoho_set_write", { enabled: false }, { write: true }), (r) => r.message); refresh(); });
  $("#zoho-disconnect")?.addEventListener("click", async () => {
    if (!confirm("Disconnect Zoho? Mirrored records are kept; syncing stops until you reconnect.")) return;
    await run(() => api("zoho_disconnect", {}, { write: true }), (r) => r.message); refresh();
  });
  $$("[data-client] button", v).forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr"), id = tr.dataset.client;
    if (b.dataset.act === "revoke") {
      if (!confirm("Revoke this connection? It stops working immediately and can't be re-enabled.")) return;
      await run(() => api("update_api_client", { id, revoke: true }, { write: true }), "Revoked.");
    } else {
      const scopes = $$("input[type=checkbox]:checked", tr).map((c) => c.value);
      await run(() => api("update_api_client", { id, scopes }, { write: true }), "Permissions saved.");
    }
    refresh();
  }));
  $("#key-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const r = await run(() => api("create_api_key", { name: f.get("name"), source: f.get("source"), scopes: f.getAll("scope") }, { write: true }));
    $("#new-key").innerHTML = `<div class="banner" style="margin-top:10px">${esc(r.message)}</div><p class="keybox" style="margin-top:8px">${esc(r.api_key)}</p><button class="btn small" id="copy-key">Copy key</button>`;
    $("#copy-key").addEventListener("click", () => navigator.clipboard.writeText(r.api_key).then(() => toast("Key copied.")));
  });
  $$("[data-export]", v).forEach((b) => b.addEventListener("click", () => exportCsv(b.dataset.export)));
  $("#backup").addEventListener("click", async () => {
    const r = await run(() => api("backup"), "Backup created.");
    download(r.filename, JSON.stringify(r.backup, null, 1), "application/json");
  });
};

// ---------------------------------------------------------------------------
// Header counts
// ---------------------------------------------------------------------------
async function updateCounts() {
  try {
    const [d, s] = await Promise.all([api("list_drafts", { status: "open" }), api("sync_status")]);
    $("#drafts-count").textContent = d.count || "";
    $("#review-count").textContent = s.open_review_items.length || "";
    const last = s.runs[0];
    const pill = $("#sync-pill");
    if (s.zoho?.status !== "connected") { pill.textContent = "Zoho not connected"; pill.className = "pill sample"; }
    else if (last) { pill.textContent = `Synced ${when(last.started_at)} (${last.status})`; pill.className = "pill" + (last.status === "succeeded" ? " live" : ""); }
    else { pill.textContent = "Connected, not synced yet"; pill.className = "pill"; }
  } catch { /* shown elsewhere */ }
}

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { showLogin(); return; }
  showApp();
  selectTab(location.hash.slice(1) || "overview");
  updateCounts();
}
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") showLogin(); });
start();
