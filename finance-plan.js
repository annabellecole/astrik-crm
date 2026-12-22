/* ===================================================================
   Astrik finance planning engine (ported from the Python fork:
   finance/calc.py, finance/growth.py, finance/dashboard.py, finance/dates.py).
   Pure functions. Money is in float pounds. Months are "YYYY-MM".
   buildDashboard(edge, inputs, benchmarks, today) returns the payload the
   dashboard renders. `edge` carries Zoho-derived aggregates (in pounds):
     months: [{month, paid, expenses, invoiced}]  (whole history, oldest first)
     periods: {tax_year, previous_tax_year, calendar_ytd} each
              {invoiced, paid, expenses, revenue, profit, margin, start, end, label}
     receivables: {outstanding_total, overdue_total, overdue_count, outstanding:[...]}
     window_categories: {accountName: totalOverWindow}   (last 6 completed months)
     twelve_categories: {accountName: totalOver12mo}      (for Where the money goes)
   =================================================================== */
"use strict";
(function (root) {

const FREQUENCY_MONTHS = { monthly: 1, quarterly: 3, annual: 12, yearly: 12 };

// ---- numbers -------------------------------------------------------
function r2(x) { x = Number(x) || 0; return Math.round((x + (x >= 0 ? 1e-9 : -1e-9)) * 100) / 100; }
function num(x) { const n = Number(x); return isNaN(n) ? 0 : n; }
function fmtGbp(x) { x = r2(x); const s = x < 0 ? "-" : ""; return s + "£" + Math.abs(x).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtPct(ratio, dp) { if (ratio === null || ratio === undefined) return "n/a"; return (ratio * 100).toFixed(dp === undefined ? 1 : dp) + "%"; }
function margin(rev, costs) { if (!rev) return null; return (rev - costs) / rev; }
function cmRatio(rev, varc) { if (!rev || rev <= 0) return null; return (rev - varc) / rev; }
function breakevenRevenue(fixed, cm) { if (cm === null || cm === undefined || cm <= 0) return null; return fixed / cm; }

// ---- dates ---------------------------------------------------------
const MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function parseDate(v) {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate() };
  const t = String(v).trim().slice(0, 10);
  let mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (mm) return { y: +mm[1], m: +mm[2], d: +mm[3] };
  mm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  if (mm) return { y: +mm[3], m: +mm[2], d: +mm[1] };
  return null;
}
function iso(p) { return p ? (String(p.y).padStart(4, "0") + "-" + String(p.m).padStart(2, "0") + "-" + String(p.d).padStart(2, "0")) : ""; }
function fmtDate(v) { const p = parseDate(v); return p ? (String(p.d).padStart(2, "0") + "/" + String(p.m).padStart(2, "0") + "/" + p.y) : ""; }
function monthKey(v) { const p = parseDate(v); return p ? (String(p.y).padStart(4, "0") + "-" + String(p.m).padStart(2, "0")) : ""; }
function monthLabel(key) { const [y, m] = key.split("-"); return MONTH_NAMES[+m - 1] + " " + y; }
function addMonths(key, n) { let [y, m] = key.split("-").map(Number); const t = y * 12 + (m - 1) + n; return String(Math.floor(t / 12)).padStart(4, "0") + "-" + String((t % 12) + 1).padStart(2, "0"); }
function monthRange(a, b) { const out = []; let k = a; while (k <= b) { out.push(k); k = addMonths(k, 1); } return out; }
function taxYearStart(today) { const p = parseDate(today); const start = { y: p.y, m: 4, d: 6 }; return iso(p) >= iso(start) ? start : { y: p.y - 1, m: 4, d: 6 }; }
function taxYearBounds(today) { const s = taxYearStart(today); return [s, { y: s.y + 1, m: 4, d: 5 }]; }
function taxYearLabel(today) { const [s, e] = taxYearBounds(today); return fmtDate(iso(s)) + " to " + fmtDate(iso(e)); }

// ---- baseline, retainers, planning revenue -------------------------
function lineAmount(line, basis) {
  if (line.planning !== null && line.planning !== undefined && line.planning !== "") return num(line.planning);
  const low = num(line.low);
  const high = (line.high === null || line.high === undefined || line.high === "") ? low : num(line.high);
  if (basis === "low") return low;
  if (basis === "mid") return (low + high) / 2;
  return high;
}
function lineMonthlyCost(line, basis) { const months = FREQUENCY_MONTHS[(line.frequency || "monthly").toLowerCase()] || 1; return lineAmount(line, basis) / months; }
function activeInMonth(item, month, sf, ef) {
  sf = sf || "start"; ef = ef || "ends";
  const start = item[sf], end = item[ef];
  if (start && monthKey(start) > month) return false;
  if (end && monthKey(end) < month) return false;
  return true;
}
function baselineRows(inputs, month, today) {
  const basis = inputs.cost_planning_basis || "high";
  const rows = [];
  for (const line of inputs.baseline || []) {
    const active = (line.include !== false) && (month === null || month === undefined || activeInMonth(line, month));
    const contractEnd = line.contract_end ? parseDate(line.contract_end) : null;
    const lockedNow = !!line.locked && (contractEnd === null || iso(contractEnd) >= iso(parseDate(today)));
    rows.push({
      id: line.id, name: line.name, category: line.category || "",
      monthly_cost: active ? r2(lineMonthlyCost(line, basis)) : 0.0,
      low: r2(line.low), high: r2(line.high),
      frequency: line.frequency || "monthly", cost_type: line.cost_type || "fixed",
      source: line.source || "business",
      contract_end: line.contract_end || "",
      contract_end_display: line.contract_end ? fmtDate(line.contract_end) : "Not set",
      ends: line.ends || "", locked: lockedNow, include: line.include !== false,
      notes: line.notes || "", action: line.action || "keep",
      non_deductible: !!line.non_deductible, start: line.start || "",
      amount_missing: (line.low === null || line.low === undefined || line.low === "") && (line.planning === null || line.planning === undefined || line.planning === ""),
    });
  }
  return rows;
}
function freelancerMonthlyCost(inputs, profile) {
  if (profile && profile.freelancer !== null && profile.freelancer !== undefined) return num(profile.freelancer);
  const f = inputs.freelancer || {};
  return num(f.hourly_cost) * num(f.planning_hours_per_month);
}
function monthOverride(inputs, month) { if (!month) return null; return (inputs.month_overrides || []).find(o => o.month === month) || null; }
function baselineSummary(inputs, month, today, profile, useOverrides) {
  const rows = baselineRows(inputs, month === undefined ? null : month, today);
  const fixed = rows.filter(r => r.cost_type === "fixed").reduce((s, r) => s + r.monthly_cost, 0);
  const variableLines = rows.filter(r => r.cost_type === "variable").reduce((s, r) => s + r.monthly_cost, 0);
  let freelancer = freelancerMonthlyCost(inputs, profile);
  let dayToDay = num((profile || {}).day_to_day);
  const override = useOverrides ? monthOverride(inputs, month) : null;
  if (override) {
    if (override.freelancer !== null && override.freelancer !== undefined && override.freelancer !== "") freelancer = num(override.freelancer);
    if (override.day_to_day !== null && override.day_to_day !== undefined && override.day_to_day !== "") dayToDay = num(override.day_to_day);
  }
  return {
    override: !!override, rows,
    fixed: r2(fixed + dayToDay), subscriptions: r2(fixed), day_to_day: r2(dayToDay),
    variable_lines: r2(variableLines), freelancer: r2(freelancer), variable: r2(variableLines + freelancer),
    total: r2(fixed + dayToDay + variableLines + freelancer),
    business: r2(rows.filter(r => r.source === "business").reduce((s, r) => s + r.monthly_cost, 0)),
    personal: r2(rows.filter(r => r.source === "personal").reduce((s, r) => s + r.monthly_cost, 0)),
  };
}
function retainerIncome(inputs, month) {
  let total = 0;
  for (const ret of inputs.retainers || []) if (month === null || month === undefined || activeInMonth(ret, month, "start", "end")) total += num(ret.monthly_amount);
  return total;
}
function adHocIncome(inputs, which) { return (inputs.ad_hoc || []).reduce((s, a) => s + num(a[which]), 0); }
function planningRevenue(inputs, month) { return retainerIncome(inputs, month) + adHocIncome(inputs, "low"); }

function breakeven(inputs, today, actualCm, profile) {
  const base = baselineSummary(inputs, undefined, today, profile, false);
  const revenue = (profile && profile.revenue) || planningRevenue(inputs);
  const cm = cmRatio(revenue, base.variable);
  const be = breakevenRevenue(base.fixed, cm);
  const result = {
    fixed_costs: base.fixed, variable_costs: base.variable, planning_revenue: r2(revenue),
    cm_ratio: cm, breakeven_revenue: be === null ? null : r2(be),
    headroom: be === null ? null : r2(revenue - be), baseline: base,
  };
  if (actualCm && actualCm.cm_ratio !== null && actualCm.cm_ratio !== undefined) {
    const beA = breakevenRevenue(base.fixed, actualCm.cm_ratio);
    result.actual = Object.assign({}, actualCm, { breakeven_revenue: beA === null ? null : r2(beA) });
  }
  return result;
}
function breakevenNow(inputs, month, today, profile) {
  const base = baselineSummary(inputs, month, today, profile, true);
  const revenue = (profile && profile.revenue) || planningRevenue(inputs, month);
  const cm = cmRatio(revenue, base.variable);
  const be = breakevenRevenue(base.fixed, cm);
  const override = monthOverride(inputs, month) || {};
  const oneOffs = (inputs.one_off_expenses || []).filter(x => x.month === month);
  return {
    month, label: monthLabel(month), fixed_costs: base.fixed, variable_costs: base.variable,
    running_costs: base.total, one_off_costs: r2(oneOffs.reduce((s, x) => s + num(x.amount), 0)),
    one_offs: oneOffs.map(x => ({ name: x.name, amount: r2(x.amount) })),
    cm_ratio: cm, breakeven_revenue: be === null ? null : r2(be),
    override: base.override, override_notes: override.notes || "", baseline: base,
  };
}

// ---- actuals (from edge aggregates) --------------------------------
function buildRows(edgeMonths, basis) {
  // edgeMonths: [{month,paid,expenses,invoiced}] -> map with revenue/profit/margin
  const map = {};
  for (const m of edgeMonths) {
    const paid = r2(m.paid), invoiced = r2(m.invoiced), expenses = r2(m.expenses);
    const revenue = basis === "cash" ? paid : invoiced;
    map[m.month] = {
      month: m.month, label: monthLabel(m.month), invoiced, paid, expenses,
      revenue: r2(revenue), profit: r2(revenue - expenses), margin: margin(revenue, expenses),
    };
  }
  return map;
}
function costProfileFromWindow(windowMonths, rowsMap, windowCategories, inputs) {
  const months = windowMonths.filter(m => rowsMap[m]);
  if (!months.length) return null;
  const groups = inputs.account_groups || {};
  const baselineSet = new Set([].concat(groups.baseline || [], groups.coaching || []));
  const freelancerSet = new Set(groups.freelancer || []);
  const n = months.length;
  let free = 0, other = 0;
  const byOther = {};
  for (const [acct, amt] of Object.entries(windowCategories || {})) {
    if (freelancerSet.has(acct)) free += num(amt);
    else if (!baselineSet.has(acct)) { other += num(amt); byOther[acct] = (byOther[acct] || 0) + num(amt); }
  }
  const revenue = months.reduce((s, m) => s + rowsMap[m].revenue, 0) / n;
  const expenses = months.reduce((s, m) => s + rowsMap[m].expenses, 0) / n;
  const d2d = Object.fromEntries(Object.entries(byOther).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r2(v / n)]));
  return {
    months: n, from: monthLabel(months[0]), to: monthLabel(months[months.length - 1]),
    revenue: r2(revenue), expenses: r2(expenses), freelancer: r2(free / n), day_to_day: r2(other / n),
    day_to_day_accounts: d2d,
  };
}
function actualContribution(windowMonths, rowsMap, windowCategories, inputs) {
  const va = new Set((inputs.variable_expense_accounts || []).map(a => a.toLowerCase()));
  if (!va.size) return null;
  const months = windowMonths.filter(m => rowsMap[m]);
  const revenue = months.reduce((s, m) => s + rowsMap[m].revenue, 0);
  let variable = 0;
  for (const [acct, amt] of Object.entries(windowCategories || {})) if (va.has(acct.toLowerCase())) variable += num(amt);
  const cm = cmRatio(revenue, variable);
  if (cm === null) return null;
  return { months: months.length, revenue: r2(revenue), variable: r2(variable), cm_ratio: cm };
}

// ---- forecast ------------------------------------------------------
function forecast(inputs, startMonth, nMonths, today, profile) {
  nMonths = Math.max(3, Math.min(6, parseInt(nMonths || 6, 10)));
  const rows = [];
  for (let i = 0; i < nMonths; i++) {
    const m = addMonths(startMonth, i);
    const retainers = retainerIncome(inputs, m);
    const adhocLow = adHocIncome(inputs, "low"), adhocHigh = adHocIncome(inputs, "high");
    const oneIn = (inputs.one_off_income || []).filter(x => x.month === m && x.amount !== null && x.amount !== undefined && x.amount !== "").reduce((s, x) => s + num(x.amount), 0);
    const unconfirmed = (inputs.one_off_income || []).filter(x => x.month === m && (x.amount === null || x.amount === undefined || x.amount === "")).map(x => x.name);
    const base = baselineSummary(inputs, m, today, profile, true);
    const oneOut = (inputs.one_off_expenses || []).filter(x => x.month === m).reduce((s, x) => s + num(x.amount), 0);
    const expenses = base.total + oneOut;
    const revPlan = retainers + adhocLow + oneIn, revHigh = retainers + adhocHigh + oneIn;
    rows.push({
      month: m, label: monthLabel(m), retainers: r2(retainers), ad_hoc_low: r2(adhocLow), ad_hoc_high: r2(adhocHigh),
      one_off_income: r2(oneIn), unconfirmed_income: unconfirmed, revenue_planning: r2(revPlan), revenue_high: r2(revHigh),
      baseline_costs: r2(base.subscriptions + base.variable_lines), freelancer: base.freelancer, day_to_day: base.day_to_day,
      override: base.override, one_off_expenses: r2(oneOut), expenses: r2(expenses),
      profit_planning: r2(revPlan - expenses), profit_high: r2(revHigh - expenses), margin_planning: margin(revPlan, expenses),
    });
  }
  return rows;
}

// ---- scenarios -----------------------------------------------------
function profitGap(rev, exp, target) { return exp - rev * (1 - target); }
function retainersNeeded(gap, rv, xc, target) { if (gap <= 0) return 0; const per = rv * (1 - target) - xc; if (per <= 0) return null; return Math.ceil(gap / per - 1e-9); }
function freelancerHoursNeeded(gap, rate, cost, target) { if (gap <= 0) return 0; const per = rate * (1 - target) - cost; if (per <= 0) return null; return Math.ceil(gap / per - 1e-9); }
function affordableUnbilledHours(rev, exp, cost, target) { if (cost <= 0) return 0; return Math.max(0, -profitGap(rev, exp, target) / cost); }
function names(rows) { const ns = rows.map(r => r.name); if (ns.length <= 1) return ns.join(""); return ns.slice(0, -1).join(", ") + " and " + ns[ns.length - 1]; }
function chooseCuts(gap, rows) {
  let candidates = rows.filter(r => r.include && r.monthly_cost > 0 && !r.locked && r.action !== "swap" && r.action !== "ending");
  const locked = rows.filter(r => r.include && r.monthly_cost > 0 && r.locked);
  candidates = candidates.slice().sort((a, b) => b.monthly_cost - a.monthly_cost);
  let chosen = [], saved = 0;
  for (const r of candidates) { if (saved >= gap - 1e-9) break; chosen.push(r); saved += r.monthly_cost; }
  const closes = saved >= gap - 1e-9;
  if (closes && chosen.length) {
    const before = saved - chosen[chosen.length - 1].monthly_cost;
    const head = chosen.slice(0, -1);
    const remaining = candidates.filter(r => !head.includes(r));
    const fits = remaining.filter(r => before + r.monthly_cost >= gap - 1e-9);
    if (fits.length) { const best = fits.reduce((a, b) => (a.monthly_cost <= b.monthly_cost ? a : b)); chosen = head.concat([best]); saved = before + best.monthly_cost; }
  }
  return { lines: chosen, saving: r2(saved), closes_gap: closes, shortfall: r2(Math.max(0, gap - saved)), locked };
}
function freelancerRateLines(result, sc, hourlyCost, m, gap) {
  const lo = num(sc.charge_rate_min) || 50, hi = num(sc.charge_rate_max) || 60, step = (num(sc.charge_rate_step) || 5) || 5;
  for (let rate = lo; rate <= hi + 1e-9; rate += step) {
    const perHour = rate - hourlyCost, workMargin = rate ? perHour / rate : 0;
    let text;
    if (gap > 0) {
      const h = freelancerHoursNeeded(gap, rate, hourlyCost, m);
      text = h === null ? ("At " + fmtGbp(rate) + " an hour, resold freelancer work does not earn enough to raise margin to " + fmtPct(m) + ".")
        : ("Billing " + h + " hours a month of freelancer work at " + fmtGbp(rate) + " an hour (costing " + fmtGbp(hourlyCost) + " an hour) would reach the target.");
    } else {
      text = "Each freelancer hour resold at " + fmtGbp(rate) + " an hour adds " + fmtGbp(perHour) + " of profit (" + fmtPct(workMargin) + " margin on that work).";
    }
    result.freelancer_options.push(text);
  }
}
function scenarioForTarget(revenue, expenses, target, inputs, baseline) {
  const m = num(target.margin);
  const sc = inputs.scenario || {}, f = inputs.freelancer || {};
  const hourlyCost = num(f.hourly_cost);
  const current = margin(revenue, expenses), gap = profitGap(revenue, expenses, m);
  const result = { id: target.id, label: target.label, target_margin: m, current_margin: current, gap: r2(gap), on_target: gap <= 0, progress: null, income_options: [], cost_options: [], freelancer_options: [] };
  const targetProfit = revenue * m;
  if (targetProfit > 0) result.progress = Math.max(0, Math.min(1, (revenue - expenses) / targetProfit));
  if (gap <= 0) {
    const headroom = -gap;
    result.summary = "Current figures are above the " + fmtPct(m) + " target margin by " + fmtGbp(headroom) + " a month.";
    result.income_options.push("Costs could rise by up to " + fmtGbp(headroom) + " a month before margin falls to " + fmtPct(m) + ".");
    const reviewable = baseline.filter(r => r.include && r.monthly_cost > 0 && !r.locked && r.action !== "swap" && r.action !== "ending").sort((a, b) => b.monthly_cost - a.monthly_cost).slice(0, 3);
    if (reviewable.length) { const saving = reviewable.reduce((s, r) => s + r.monthly_cost, 0); result.cost_options.push("Cancelling or downgrading " + names(reviewable) + " (" + fmtGbp(saving) + " a month) would raise the margin to " + fmtPct(margin(revenue, expenses - saving)) + "."); }
    for (const r of baseline) if (r.include && r.monthly_cost > 0 && r.notes && ["cheaper tier", "free plan"].some(w => r.notes.toLowerCase().includes(w))) result.cost_options.push(r.name + ": " + r.notes);
    if (hourlyCost > 0) { const hrs = affordableUnbilledHours(revenue, expenses, hourlyCost, m); result.freelancer_options.push("You could afford about " + hrs.toFixed(1) + " hours a month of unbilled freelancer time at " + fmtGbp(hourlyCost) + " an hour and stay at the " + fmtPct(m) + " margin."); }
    freelancerRateLines(result, sc, hourlyCost, m, 0);
    return result;
  }
  result.summary = "Profit is " + fmtGbp(gap) + " a month short of the " + fmtPct(m) + " target margin (currently " + (current !== null ? fmtPct(current) : "no revenue") + ").";
  const rv = num(sc.new_retainer_value), xc = num(sc.expense_increase_per_retainer);
  const n = rv > 0 ? retainersNeeded(gap, rv, xc, m) : null;
  if (n) { const nr = revenue + n * rv, ne = expenses + n * xc; result.income_options.push("Signing " + n + " " + (n === 1 ? "retainer" : "retainers") + " at " + fmtGbp(rv) + " a month, with expenses rising by " + fmtGbp(n * xc) + " a month, would reach the target (estimated margin " + fmtPct(margin(nr, ne)) + ")."); }
  else if (rv > 0) result.income_options.push("A new retainer at " + fmtGbp(rv) + " a month with " + fmtGbp(xc) + " of extra cost cannot reach this margin on its own.");
  const extraRevenue = m < 1 ? gap / (1 - m) : null;
  if (extraRevenue !== null) { const recurring = retainerIncome(inputs); let line = "Adding " + fmtGbp(extraRevenue) + " a month of revenue with no extra cost would reach the target"; if (recurring > 0) line += ", for example a fee rise of " + fmtPct(extraRevenue / recurring) + " across existing retainers"; result.income_options.push(line + "."); }
  const cuts = chooseCuts(gap, baseline);
  result.cost_options.push("Expenses would need to fall by " + fmtGbp(gap) + " a month to reach the target.");
  if (cuts.lines.length && cuts.closes_gap) result.cost_options.push("Cancelling or downgrading " + names(cuts.lines) + " (" + fmtGbp(cuts.saving) + " a month) would close the gap.");
  else if (cuts.lines.length) result.cost_options.push("Cutting every reviewable baseline line (" + fmtGbp(cuts.saving) + " a month) would leave a gap of " + fmtGbp(cuts.shortfall) + ". Cost cuts alone will not reach this target.");
  for (const lk of cuts.locked) result.cost_options.push(lk.name + " is under a locked contract (end date: " + lk.contract_end_display + "), so it is not included in cuts.");
  freelancerRateLines(result, sc, hourlyCost, m, gap);
  return result;
}
function scenarios(inputs, benchmarks, basis, baseline) {
  let targets = (benchmarks.targets || []).filter(t => t.margin !== null && t.margin !== undefined);
  const custom = inputs.custom_target_margin;
  if (custom !== null && custom !== undefined && custom !== "") targets = targets.concat([{ id: "custom", label: "Your own target", margin: num(custom), status: "custom" }]);
  return targets.map(t => Object.assign(scenarioForTarget(basis.revenue, basis.expenses, t, inputs, baseline), { status: t.status, source: t }));
}

// ---- what-if -------------------------------------------------------
function suggestionAmounts(s, customerAvgs) {
  let revenue = s.revenue_change;
  if ((revenue === null || revenue === undefined || revenue === "") && s.customer && s.rate_from) {
    const avg = (customerAvgs || {})[s.customer] || 0;
    revenue = avg * (num(s.rate_to) / num(s.rate_from) - 1);
  }
  return [num(revenue), num(s.cost_change)];
}
function whatIf(inputs, forecastRows, customerAvgs) {
  const n = forecastRows.length;
  if (!n) return [];
  const baseRev = forecastRows.reduce((s, r) => s + r.revenue_planning, 0);
  const baseExp = forecastRows.reduce((s, r) => s + r.expenses, 0);
  const baseMargin = margin(baseRev, baseExp);
  const target = num(inputs.target_margin) || 0.18;
  const out = [];
  for (const s of inputs.suggestions || []) {
    const [rev, cost] = suggestionAmounts(s, customerAvgs);
    const start = s.start || "";
    const deltas = forecastRows.map(r => { const on = !start || r.month >= start; return { month: r.month, revenue: r2(on ? rev : 0), cost: r2(on ? cost : 0) }; });
    const active = deltas.filter(d => d.revenue || d.cost).length;
    const dRev = deltas.reduce((s2, d) => s2 + d.revenue, 0), dCost = deltas.reduce((s2, d) => s2 + d.cost, 0);
    const newMargin = margin(baseRev + dRev, baseExp + dCost);
    const profitChange = (dRev - dCost) / n;
    const when = (!start || start <= forecastRows[0].month) ? "" : (" from " + monthLabel(start));
    let text;
    if (s.kind === "swap" && !rev && !cost) text = "No change in cost until you enter the new tool's price difference. A swap is worth it if the new tool saves you time or adds something clients will pay for.";
    else { const perMonth = rev - cost; text = (perMonth >= 0 ? "Raises" : "Lowers") + " profit by " + fmtGbp(Math.abs(perMonth)) + " a month" + when + ". Margin over the next " + n + " months: " + fmtPct(baseMargin) + " to " + fmtPct(newMargin) + "."; }
    out.push({ id: s.id, title: s.title, kind: s.kind || "income", why: s.why || "", source: s.source || "", url: s.url || "", start, revenue_change: r2(rev), cost_change: r2(cost), active_months: active, deltas, profit_change_monthly: r2(profitChange), margin_before: baseMargin, margin_after: newMargin, meets_target: newMargin !== null && newMargin >= target, effect: text });
  }
  return out;
}
function gauge(value, goal) {
  if (value === null || value === undefined || !goal) return { value: value === undefined ? null : value, goal: goal || null, share: null, gap: null };
  return { value: Math.abs(value) > 1 ? r2(value) : value, goal, share: Math.max(0, Math.min(1, value / goal)), gap: goal > value ? r2(goal - value) : 0.0 };
}

// ---- growth --------------------------------------------------------
const QUARTERS = [["Q1", "Jan to Mar", [1, 2, 3]], ["Q2", "Apr to Jun", [4, 5, 6]], ["Q3", "Jul to Sep", [7, 8, 9]], ["Q4", "Oct to Dec", [10, 11, 12]]];
function gmkey(v) { if (v === null || v === undefined || v === "") return ""; const t = String(v); return (t.length >= 7 && t[4] === "-") ? t.slice(0, 7) : monthKey(t); }
function gactive(item, month) { const s = gmkey(item.start), e = gmkey(item.end); return (!s || s <= month) && (!e || e >= month); }
function gsettings(inputs) {
  const g = Object.assign({}, inputs.growth || {});
  const plan = inputs.plan || {};
  if (g.freelancer_share === undefined) g.freelancer_share = plan.freelancer_share !== undefined ? plan.freelancer_share : 0.2222;
  if (g.day_to_day_base === undefined) g.day_to_day_base = 270.0;
  if (g.day_to_day_share === undefined) g.day_to_day_share = 0.05;
  if (g.tools_per_client === undefined) g.tools_per_client = 15.0;
  if (g.vat_threshold === undefined) g.vat_threshold = 90000.0;
  if (g.clients === undefined) g.clients = [];
  if (g.years === undefined) g.years = {};
  return g;
}
function clientAmounts(inputs, month) {
  const g = gsettings(inputs), prev = addMonths(month, -1), out = [];
  for (const c of g.clients) {
    if (!gactive(c, month)) continue;
    const kind = c.kind || "client";
    let amount;
    if (kind === "rise") {
      let base = retainerIncome(inputs, prev) + g.clients.filter(o => (o.kind || "client") !== "rise" && gactive(o, prev)).reduce((s, o) => s + num(o.monthly), 0);
      amount = base * num(c.pct) / 100;
      const start = gmkey(c.start);
      if (start && start < month) {
        const p0 = addMonths(start, -1);
        const base0 = retainerIncome(inputs, p0) + g.clients.filter(o => (o.kind || "client") !== "rise" && gactive(o, p0)).reduce((s, o) => s + num(o.monthly), 0);
        amount = base0 * num(c.pct) / 100;
      }
    } else amount = num(c.monthly);
    out.push({ id: c.id, name: c.name, kind, amount: r2(amount), adds_work: kind === "client" });
  }
  return out;
}
function monthPlan(inputs, month, today) {
  const g = gsettings(inputs);
  const current = retainerIncome(inputs, month), adhoc = adHocIncome(inputs, "low");
  const planned = clientAmounts(inputs, month);
  const newv = planned.reduce((s, p) => s + p.amount, 0);
  const work = planned.filter(p => p.adds_work).reduce((s, p) => s + p.amount, 0);
  const nNew = planned.filter(p => p.kind === "client").length;
  const oneIn = (inputs.one_off_income || []).filter(x => gmkey(x.month) === month && x.amount !== null && x.amount !== undefined && x.amount !== "").reduce((s, x) => s + num(x.amount), 0);
  const rows = baselineRows(inputs, month, today);
  const subs = rows.reduce((s, r) => s + r.monthly_cost, 0);
  const missing = rows.filter(r => r.amount_missing && r.include && (!r.start || gmkey(r.start) <= month)).map(r => r.name);
  const oneOut = (inputs.one_off_expenses || []).filter(x => gmkey(x.month) === month).reduce((s, x) => s + num(x.amount), 0);
  let freelancer = num(g.freelancer_share) * work;
  let day = num(g.day_to_day_base) + num(g.day_to_day_share) * work;
  const override = monthOverride(inputs, month);
  if (override) {
    if (override.freelancer !== null && override.freelancer !== undefined && override.freelancer !== "") freelancer = num(override.freelancer);
    if (override.day_to_day !== null && override.day_to_day !== undefined && override.day_to_day !== "") day = num(override.day_to_day);
  }
  const tools = num(g.tools_per_client) * nNew;
  const revenue = current + adhoc + newv + oneIn;
  const expenses = subs + freelancer + day + tools + oneOut;
  return {
    month, label: monthLabel(month), current_clients: r2(current + adhoc), new_clients: r2(newv), one_off_income: r2(oneIn),
    revenue: r2(revenue), recurring: r2(current + adhoc + newv), subscriptions: r2(subs), freelancer: r2(freelancer),
    day_to_day: r2(day), tools: r2(tools), one_off_costs: r2(oneOut), expenses: r2(expenses),
    profit: r2(revenue - expenses), margin: margin(revenue, expenses), clients: planned,
    client_count: (inputs.retainers || []).filter(r => activeInMonth(r, month, "start", "end")).length + nNew,
    missing_costs: missing,
  };
}
function yearStatus(year, years, today) { const ty = parseDate(today).y; if (year < ty) return "archived"; const live = years.filter(y => y >= ty); return (live.length && year === Math.min.apply(null, live)) ? "current" : "draft"; }
function growthBuild(inputs, actualRows, today) {
  const g = gsettings(inputs);
  const years = Object.keys(g.years).map(Number).sort((a, b) => a - b);
  if (!years.length) return { years: [], settings: g };
  const thisMonth = monthKey(today);
  const allMonths = monthRange(years[0] + "-01", years[years.length - 1] + "-12");
  const plans = {}; allMonths.forEach(m => { plans[m] = monthPlan(inputs, m, today); });
  const done = allMonths.filter(m => m < thisMonth && actualRows[m]);
  const recent = done.slice(-3);
  let revGap = 0, expGap = 0;
  if (recent.length) {
    revGap = recent.reduce((s, m) => s + (actualRows[m].paid - plans[m].revenue), 0) / recent.length;
    expGap = recent.reduce((s, m) => s + (actualRows[m].expenses - plans[m].expenses), 0) / recent.length;
  }
  for (const m of allMonths) {
    const p = plans[m];
    if (done.includes(m)) {
      const a = actualRows[m];
      p.actual = { revenue: r2(a.paid), expenses: r2(a.expenses), profit: r2(a.paid - a.expenses) };
      p.outlook_revenue = p.actual.revenue; p.outlook_expenses = p.actual.expenses;
    } else {
      p.actual = null;
      p.outlook_revenue = r2(Math.max(0, p.revenue + revGap));
      p.outlook_expenses = r2(Math.max(0, p.expenses + expGap));
    }
    p.outlook_profit = r2(p.outlook_revenue - p.outlook_expenses);
  }
  let vat = null, near = null; const threshold = num(g.vat_threshold);
  for (const m of allMonths) {
    const window = monthRange(addMonths(m, -11), m);
    let total = 0;
    for (const k of window) { if (plans[k]) total += plans[k].outlook_revenue; else if (actualRows[k]) total += actualRows[k].paid; }
    plans[m].rolling_12 = r2(total);
    if (near === null && total >= threshold * 0.9) near = { month: m, label: monthLabel(m), total: r2(total) };
    if (vat === null && total > threshold) vat = { month: m, label: monthLabel(m), total: r2(total) };
  }
  const planRevMonth = num((inputs.plan || {}).revenue_monthly);
  const out = [];
  for (const y of years) {
    const months = []; for (let i = 1; i <= 12; i++) months.push(plans[y + "-" + String(i).padStart(2, "0")]);
    out.push(yearView(y, months, g, yearStatus(y, years, today), thisMonth, planRevMonth, vat, near, inputs));
  }
  return { years: out, settings: g, adjusted_by: { months: recent.map(monthLabel), revenue_gap: r2(revGap), expense_gap: r2(expGap) } };
}
function yearView(year, months, g, status, thisMonth, planRevMonth, vat, near, inputs) {
  const ycfg = g.years[String(year)] || {};
  const planTotal = months.reduce((s, m) => s + m.revenue, 0);
  const done = months.filter(m => m.actual);
  const shortfall = done.reduce((s, m) => s + (m.revenue - m.actual.revenue), 0);
  const remaining = months.filter(m => !m.actual);
  const quarters = [];
  for (const [qid, span, nums] of QUARTERS) {
    const qm = nums.map(i => months[i - 1]);
    const goalRev = qm.reduce((s, m) => s + m.revenue, 0);
    const goalProfit = qm.reduce((s, m) => s + m.profit, 0);
    const qDone = qm.filter(m => m.actual), qLeft = qm.filter(m => !m.actual);
    const actualRev = qDone.length ? qDone.reduce((s, m) => s + m.actual.revenue, 0) : null;
    let adjusted = goalRev;
    if (qDone.length) adjusted -= qDone.reduce((s, m) => s + (m.revenue - m.actual.revenue), 0);
    if (remaining.length && qLeft.length && shortfall) adjusted += shortfall * qLeft.length / remaining.length;
    const outlook = qm.reduce((s, m) => s + m.outlook_revenue, 0);
    let state;
    if (!qDone.length) state = qm[0].month > thisMonth ? "upcoming" : "in progress";
    else { const planSoFar = qDone.reduce((s, m) => s + m.revenue, 0); const ratio = planSoFar ? actualRev / planSoFar : 1; state = ratio >= 1.05 ? "ahead" : ratio >= 0.95 ? "on track" : "behind"; }
    const starts = [];
    for (const m of qm) for (const c of m.clients) { const cd = g.clients.find(x => x.id === c.id); if (cd && gmkey(cd.start) === m.month) starts.push(c.name); }
    quarters.push({
      id: qid, span, label: qid + " " + year, months: qm.map(m => m.month), focus: (ycfg.quarters || {})[qid] || "",
      goal_revenue: r2(goalRev), adjusted_goal: r2(adjusted), goal_profit: r2(goalProfit), outlook_revenue: r2(outlook),
      outlook_profit: r2(qm.reduce((s, m) => s + m.outlook_profit, 0)), actual_revenue: actualRev === null ? null : r2(actualRev),
      months_done: qDone.length, state, run_rate_end: qm[qm.length - 1].recurring, clients_end: qm[qm.length - 1].client_count,
      starts, goal_margin: margin(goalRev, goalRev - goalProfit),
    });
  }
  const totalRev = months.reduce((s, m) => s + m.revenue, 0), totalExp = months.reduce((s, m) => s + m.expenses, 0);
  const notes = (ycfg.notes || []).slice();
  const missing = Array.from(new Set([].concat.apply([], months.map(m => m.missing_costs)))).sort();
  if (missing.length) notes.push("No cost entered yet for " + missing.join(", ") + ", so it counts as £0.00. Add it under Baseline costs in Settings.");
  const vatMsgs = [[near, "Your money in over the last 12 months is forecast to pass 90% of the £THR VAT threshold in MONTH (TOTAL)."],
    [vat, "Your money in over the last 12 months is forecast to pass the £THR VAT threshold in MONTH (TOTAL). You must register for VAT within 30 days of the end of the month you pass it. Talk to your accountant before then."]];
  for (const [flag, tmpl] of vatMsgs) if (flag && flag.month.slice(0, 4) === String(year)) notes.push(tmpl.replace("THR", Math.round(num(g.vat_threshold)).toLocaleString("en-GB")).replace("MONTH", flag.label).replace("TOTAL", "£" + flag.total.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })));
  return {
    year, status, title: ycfg.title || "", summary: ycfg.summary || "", months, quarters, notes,
    totals: {
      revenue: r2(totalRev), expenses: r2(totalExp), profit: r2(totalRev - totalExp), margin: margin(totalRev, totalExp),
      outlook_revenue: r2(months.reduce((s, m) => s + m.outlook_revenue, 0)), outlook_profit: r2(months.reduce((s, m) => s + m.outlook_profit, 0)),
      plan_revenue: r2(planRevMonth * 12), plan_total: r2(planTotal), shortfall_so_far: r2(shortfall), months_done: done.length,
    },
    start_run_rate: months[0].recurring, end_run_rate: months[months.length - 1].recurring,
    start_clients: months[0].client_count, end_clients: months[months.length - 1].client_count, plan_run_rate: r2(planRevMonth),
  };
}

// ---- Where the money goes (window account averages) ---------------
function expenseBreakdown(windowCategories, windowMonths, topN) {
  const n = windowMonths.length || 1;
  const entries = Object.entries(windowCategories || {}).map(([k, v]) => [k, num(v) / n]).sort((a, b) => b[1] - a[1]);
  topN = topN || 9;
  const top = entries.slice(0, topN).map(([account, avg]) => ({ account, monthly_avg: r2(avg) }));
  const rest = entries.slice(topN).reduce((s, e) => s + e[1], 0);
  if (rest > 0.005) top.push({ account: "Everything else", monthly_avg: r2(rest) });
  return top;
}

// ---- main orchestration -------------------------------------------
function buildDashboard(edge, inputs, benchmarks, today) {
  today = today || new Date();
  const basis = inputs.profit_basis || "cash";
  const thisMonth = monthKey(today);
  const rowsMap = buildRows(edge.months || [], basis);
  const allMonths = (edge.months || []).map(m => m.month);
  const completed = allMonths.filter(m => m < thisMonth);
  const windowN = parseInt(inputs.actuals_window_months || 6, 10);
  const window = completed.slice(-windowN);
  const hasData = window.some(m => rowsMap[m] && (rowsMap[m].revenue || rowsMap[m].expenses));
  const profile = hasData ? costProfileFromWindow(window, rowsMap, edge.window_categories, inputs) : null;
  const actualCm = costActualCm(window, rowsMap, edge, inputs);
  const be = breakeven(inputs, today, actualCm, profile);
  be.now = breakevenNow(inputs, thisMonth, today, profile);
  const fc = forecast(inputs, thisMonth, inputs.forecast_months || 6, today, profile);

  const target = num(inputs.target_margin) || 0.18;
  const design = (benchmarks.targets || []).find(t => t.id === "design") || {};
  const bench2 = Object.assign({}, benchmarks, { targets: design.id ? [Object.assign({}, design, { margin: target })] : [] });
  const n = fc.length || 1;
  const fcRev = fc.reduce((s, r) => s + r.revenue_planning, 0) / n;
  const fcExp = fc.reduce((s, r) => s + r.expenses, 0) / n;
  const ownerPay = num(inputs.owner_pay_monthly);
  const scBasis = { basis: "forecast", label: "Average of the next " + fc.length + " months (forecast)", revenue: r2(fcRev), expenses_before_owner_pay: r2(fcExp), owner_pay: r2(ownerPay), expenses: r2(fcExp + ownerPay) };
  const sc = scenarios(Object.assign({}, inputs, { custom_target_margin: null }), bench2, scBasis, be.baseline.rows);

  const customerAvgs = {};  // what-if customer-rate suggestions: approximated as 0 (no per-customer feed); revenue_change-based suggestions still work
  const ideas = whatIf(inputs, fc, customerAvgs);

  const plan = inputs.plan || {};
  const planRev = num(plan.revenue_monthly);
  const planProfit = planRev * (1 - num(plan.freelancer_share)) - num(plan.business_expenses_monthly);
  const ty = edge.periods.tax_year;
  const position = {
    window: profile && { from: profile.from, to: profile.to, months: profile.months },
    margin: gauge(ty.margin, target),
    revenue: gauge(profile ? profile.revenue : null, planRev),
    profit: gauge(profile ? (profile.revenue - profile.expenses) : null, planProfit),
    expenses: profile && { value: profile.expenses, plan: r2(planRev * num(plan.freelancer_share) + num(plan.business_expenses_monthly)) },
    plan_profit_monthly: r2(planProfit),
    forecast: { revenue: r2(fcRev), expenses: r2(fcExp), profit: r2(fcRev - fcExp), margin: margin(fcRev, fcExp) },
  };

  const lastMonth = completed.length ? completed[completed.length - 1] : thisMonth;
  const last12 = allMonths.slice(-12).map(m => rowsMap[m]);

  return {
    meta: {
      today: fmtDate(today), tax_year: taxYearLabel(today), profit_basis: basis, this_month: thisMonth,
      this_month_label: monthLabel(thisMonth), last_month_label: monthLabel(lastMonth), status: edge.status || { mode: "live" },
      basis_note: basis === "cash" ? "Cash basis: revenue is counted when an invoice is marked paid in Zoho." : "Invoice basis: revenue is counted on the invoice date.",
    },
    kpis: {
      received_tax_year: ty.paid, invoiced_tax_year: ty.invoiced, expenses_tax_year: ty.expenses,
      profit_tax_year: ty.profit, margin_tax_year: ty.margin,
      outstanding: edge.receivables.outstanding_total, overdue: edge.receivables.overdue_total,
      breakeven: be.breakeven_revenue, last_month: rowsMap[lastMonth] || null,
    },
    months: allMonths.map(m => rowsMap[m]),
    months_12: last12,
    expense_breakdown: expenseBreakdown(edge.window_categories, window),
    periods: edge.periods,
    receivables: edge.receivables,
    breakeven: be,
    forecast: fc,
    profile,
    position,
    plan: Object.assign({}, plan, { profit_monthly: r2(planProfit) }),
    target_margin: target,
    what_if: ideas,
    growth: growthBuild(inputs, rowsMap, today),
    scenario_basis: scBasis,
    scenarios: sc,
    benchmarks: bench2,
    inputs,
  };
}
function costActualCm(window, rowsMap, edge, inputs) {
  return actualContribution(window, rowsMap, edge.window_categories, inputs);
}

root.FinancePlan = {
  DEFAULTS: {"_note": "Starting inputs live in Supabase (finance_plan, org-gated). This file ships blank so the public page leaks no real figures.", "profit_basis": "cash", "cost_planning_basis": "high", "target_margin": 0.18, "actuals_window_months": 6, "plan": {"label": "plan", "revenue_monthly": 0, "business_expenses_monthly": 0, "freelancer_share": 0}, "retainers": [], "ad_hoc": [], "one_off_income": [], "one_off_expenses": [], "baseline": [], "account_groups": {"_note": "", "baseline": [], "coaching": [], "freelancer": []}, "freelancer": {"name": "", "hourly_cost": 0, "planning_hours_per_month": 0, "notes": ""}, "owner_pay_monthly": 0, "scenario": "plan", "custom_target_margin": "", "forecast_months": 6, "variable_expense_accounts": [], "suggestions": [], "exclusion_rules": [], "month_overrides": [], "growth": {"clients": [], "years": {}, "freelancer_share": 0, "day_to_day_base": 0, "day_to_day_share": 0, "tools_per_client": 0}}, BENCHMARKS: {"_note": "Target margins come only from the sources listed here. Check them once a year and update the figures, dates and links.", "checked_on": "2026-12-02", "targets": [{"id": "design", "label": "Branding and design agency", "margin": 0.18, "status": "sourced", "measure": "Average after-tax net margin, design agencies, 2025 financial year", "source_title": "How Profitable Are Digital Agencies? Profit Margin Benchmarks", "publisher": "Promethean Research (2026 State of Digital Services survey)", "url": "https://prometheanresearch.com/how-profitable-are-digital-agencies/", "published": "2026-04-01", "published_display": "April 2026 (last updated 28/11/2026)", "notes": "Survey of 119 agency owners and managers, completed February 2026. Mostly North American (74% US). The report covers design agencies, not branding agencies specifically."}, {"id": "small_studio", "label": "Small studio (under 10 people), all services", "margin": 0.19, "status": "sourced", "measure": "Average after-tax net margin, agencies with 0 to 9 staff, 2025 financial year", "source_title": "How Profitable Are Digital Agencies? Profit Margin Benchmarks", "publisher": "Promethean Research (2026 State of Digital Services survey)", "url": "https://prometheanresearch.com/how-profitable-are-digital-agencies/", "published": "2026-04-01", "published_display": "April 2026 (last updated 28/11/2026)", "notes": "Same survey as above. This is the size band closest to a sole trader."}, {"id": "social", "label": "Social media management agency", "margin": 0.13, "status": "proxy", "measure": "Proxy only: average after-tax net margin of marketing agencies, 2025 financial year", "source_title": "How Profitable Are Digital Agencies? Profit Margin Benchmarks", "publisher": "Promethean Research (2026 State of Digital Services survey)", "url": "https://prometheanresearch.com/how-profitable-are-digital-agencies/", "published": "2026-04-01", "published_display": "April 2026 (last updated 28/11/2026)", "notes": "No reliable benchmark for social media management agencies specifically could be found. The target is set to the marketing agency figure as the closest sourced proxy and can be edited. Swydo's Agency Profitability Guide (published 10/02/2026, updated 20/05/2026, https://www.swydo.com/blog/agency-profitability/) lists 15% to 25% for social media agencies, but gives no source or method for that table, so it is not used as a target."}], "comparability_note": "Agency benchmarks are measured after all staff pay, including owners' salaries, and after tax. A sole trader's profit is before her own drawings and income tax, so it will usually look much higher. To compare like for like, enter a notional monthly owner pay in Inputs. The dashboard subtracts it before comparing with these targets."},
  buildDashboard, fmtGbp, fmtPct, monthLabel, r2, margin,
  // expose helpers used by UI/adapter
  _internal: { monthKey, addMonths, monthRange, taxYearStart, taxYearBounds, parseDate, iso, buildRows, costProfileFromWindow },
};
})(typeof window !== "undefined" ? window : globalThis);
