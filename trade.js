// البيع والشراء — what sold and what was bought in a period, and whether buying keeps pace with selling.
// Data from /api/trade (behind the report password when this report is locked).
import { state, api, esc, exportXlsx, fmtDate, localISO, today, reportPass, lockReports, needsReportPass, loadReportLock,
  setParams, itemSupplierOf, supplierName, inClass, classOf, classById, classPath, classOptions, mainClasses, subClasses } from "./core.js";
import { normalize } from "./normalize.js";
import { icon } from "./icons.js";
import { fold, bindFolds } from "./fold.js";

const NF = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const NF0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const money = (n) => NF0.format(Math.round(n || 0));
const num = (n) => NF.format(n || 0);
const params = () => new URLSearchParams(location.hash.split("?")[1] || "");
const MODES = { sales: "مبيعات", buys: "مشتريات", compare: "مقارنة", classes: "حسب التصنيف", users: "حسب المستخدم" };
const MODE_ICON = { sales: "chart", buys: "truck", compare: "moves", classes: "layers", users: "user" };
const PRESETS = { today: "اليوم", week: "هذا الأسبوع", month: "هذا الشهر", last30: "آخر 30 يوماً", lastmonth: "الشهر الماضي" };
const VERDICT = {
  over: { label: "شراء زائد", cls: "c-stagnant", hint: "اشتريت أكثر مما بعت بكثير — يتكدّس المخزون" },
  under: { label: "شراء أقل من البيع", cls: "c-soon", hint: "بعت أكثر مما اشتريت — الرصيد ينزل وقد تنفد" },
  ok: { label: "متوازن", cls: "c-ok", hint: "الشراء قريب من البيع" },
};

// ---------- period ----------
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function presetRange(p) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  if (p === "today") return [t, t];
  if (p === "week") return [addDays(t, -((t.getDay() + 1) % 7)), t];          // the week starts on Saturday
  if (p === "last30") return [addDays(t, -29), t];
  if (p === "lastmonth") return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)];
  return [new Date(t.getFullYear(), t.getMonth(), 1), t];                     // month (default)
}
function period(p) {
  const preset = p.get("p") || (p.get("from") ? "custom" : "month");
  if (preset === "custom" && p.get("from") && p.get("to")) return { preset, from: p.get("from"), to: p.get("to") };
  const [a, b] = presetRange(preset === "custom" ? "month" : preset);
  return { preset: preset === "custom" ? "month" : preset, from: localISO(a), to: localISO(b) };
}
function previous(from, to) {   // the same number of days just before
  const a = new Date(from + "T00:00:00"), b = new Date(to + "T00:00:00");
  const days = Math.round((b - a) / 86400000) + 1;
  return { from: localISO(addDays(a, -days)), to: localISO(addDays(a, -1)) };
}

// ---------- data ----------
const cache = new Map();   // "from|to|store|user" -> response
async function fetchTrade(from, to, store, user = "", fresh = false) {
  const key = `${from}|${to}|${store}|${user}`;
  if (!fresh && cache.has(key)) return cache.get(key);
  const qs = new URLSearchParams({ from, to }); if (store !== "") qs.set("store", store); if (user) qs.set("user", user);
  const res = await api(`/api/trade?${qs}`, { headers: { "X-Report-Pass": encodeURIComponent(reportPass()) } });
  const data = await res.json();
  cache.set(key, data);
  return data;
}

const rowOf = (code) => state.data?.rows.find((r) => r.code === code);
function enrich(items) {
  return items.map((x) => {
    const r = rowOf(x.code);
    const soldQty = x.sold_qty - x.ret_qty, soldValue = x.sold_value - x.ret_value, soldCost = x.sold_cost - x.ret_cost;
    const buyQty = x.buy_qty - x.bret_qty, buyValue = x.buy_value - x.bret_value;
    return { ...x, name: r?.name || `مادة ${x.code}`, stock: r ? r.total : null, barcodes: r?.barcodes || [],
      soldQty, soldValue, soldCost, profit: soldValue - soldCost, buyQty, buyValue,
      priceUp: x.last_buy_price != null && x.prev_buy_price != null && x.last_buy_price > x.prev_buy_price };
  });
}
function verdict(x, pct) {
  if (x.buyQty <= 0 && x.soldQty <= 0) return null;
  if (x.soldQty <= 0) return "over";
  if (x.buyQty <= 0) return "under";
  const diff = (x.buyQty - x.soldQty) / x.soldQty * 100;
  return diff > pct ? "over" : diff < -pct ? "under" : "ok";
}
function totals(items) {
  return items.reduce((a, x) => ({
    soldValue: a.soldValue + x.soldValue, soldQty: a.soldQty + x.soldQty, soldCost: a.soldCost + x.soldCost,
    retValue: a.retValue + x.ret_value, retQty: a.retQty + x.ret_qty, profit: a.profit + x.profit,
    buyValue: a.buyValue + x.buyValue, buyQty: a.buyQty + x.buyQty, bretValue: a.bretValue + x.bret_value,
  }), { soldValue: 0, soldQty: 0, soldCost: 0, retValue: 0, retQty: 0, profit: 0, buyValue: 0, buyQty: 0, bretValue: 0 });
}

// ---------- columns per mode ----------
function columns(mode, sum) {
  const share = (v, all) => (all ? `${NF.format(Math.round(v / all * 1000) / 10)}%` : "—");
  const name = { key: "name", label: "المادة", cell: (x) => `<td class="name"><button type="button" class="linklike" data-open="${x.code}">${esc(x.name)}</button><div class="sub">${x.code}${supplierName(itemSupplierOf(x.code)) ? " · " + esc(supplierName(itemSupplierOf(x.code))) : ""}</div></td>`, x: (x) => x.name };
  if (mode === "sales") return [name,
    { key: "soldQty", label: "الكمية المباعة", cell: (x) => `<td class="num">${num(x.soldQty)}${x.ret_qty ? `<div class="sub">مرتجع ${num(x.ret_qty)}</div>` : ""}</td>`, x: (x) => x.soldQty },
    { key: "soldValue", label: "قيمة المبيعات", cell: (x) => `<td class="num"><b>${money(x.soldValue)}</b></td>`, x: (x) => x.soldValue },
    { key: "avg", label: "متوسط سعر البيع", val: (x) => (x.soldQty ? x.soldValue / x.soldQty : 0), cell: (x) => `<td class="num">${x.soldQty ? money(x.soldValue / x.soldQty) : "—"}</td>`, x: (x) => (x.soldQty ? x.soldValue / x.soldQty : "") },
    { key: "profit", label: "الربح", cell: (x) => `<td class="num ${x.profit < 0 ? "neg" : ""}">${money(x.profit)}${x.soldValue ? `<div class="sub">${NF.format(Math.round(x.profit / x.soldValue * 1000) / 10)}%</div>` : ""}</td>`, x: (x) => x.profit },
    { key: "share", label: "من المجموع", val: (x) => x.soldValue, cell: (x) => `<td class="num">${share(x.soldValue, sum.soldValue)}</td>`, x: (x) => (sum.soldValue ? x.soldValue / sum.soldValue : 0) },
  ];
  if (mode === "buys") return [name,
    { key: "buyQty", label: "الكمية المشتراة", cell: (x) => `<td class="num">${num(x.buyQty)}${x.bret_qty ? `<div class="sub">مرتجع ${num(x.bret_qty)}</div>` : ""}</td>`, x: (x) => x.buyQty },
    { key: "buyValue", label: "كلفة الشراء", cell: (x) => `<td class="num"><b>${money(x.buyValue)}</b></td>`, x: (x) => x.buyValue },
    { key: "avg", label: "متوسط سعر الشراء", val: (x) => (x.buyQty ? x.buyValue / x.buyQty : 0), cell: (x) => `<td class="num">${x.buyQty ? money(x.buyValue / x.buyQty) : "—"}</td>`, x: (x) => (x.buyQty ? x.buyValue / x.buyQty : "") },
    { key: "last_buy_price", label: "آخر سعر شراء", val: (x) => x.last_buy_price || 0, cell: (x) => `<td class="num">${x.last_buy_price != null ? money(x.last_buy_price) : "—"}${x.priceUp ? `<div class="sub up" title="السعر السابق ${money(x.prev_buy_price)}">${icon("chevron-up", 14)} ارتفع من ${money(x.prev_buy_price)}</div>` : ""}</td>`, x: (x) => x.last_buy_price ?? "" },
    { key: "share", label: "من المجموع", val: (x) => x.buyValue, cell: (x) => `<td class="num">${share(x.buyValue, sum.buyValue)}</td>`, x: (x) => (sum.buyValue ? x.buyValue / sum.buyValue : 0) },
  ];
  return [name,
    { key: "buyQty", label: "اشتريت", cell: (x) => `<td class="num">${num(x.buyQty)}</td>`, x: (x) => x.buyQty },
    { key: "soldQty", label: "بعت", cell: (x) => `<td class="num">${num(x.soldQty)}</td>`, x: (x) => x.soldQty },
    { key: "diff", label: "الفرق", val: (x) => x.buyQty - x.soldQty, cell: (x) => `<td class="num ${x.buyQty - x.soldQty < 0 ? "neg" : ""}">${num(x.buyQty - x.soldQty)}</td>`, x: (x) => x.buyQty - x.soldQty },
    { key: "stock", label: "الرصيد الآن", val: (x) => x.stock ?? -Infinity, cell: (x) => `<td class="num">${x.stock == null ? "—" : num(x.stock)}</td>`, x: (x) => x.stock ?? "" },
    { key: "verdict", label: "الحكم", val: (x) => ["under", "over", "ok"].indexOf(x.v), cell: (x) => `<td><span class="chip ${VERDICT[x.v].cls}" title="${esc(VERDICT[x.v].hint)}">${VERDICT[x.v].label}</span></td>`, x: (x) => VERDICT[x.v].label },
  ];
}
const DEFAULT_SORT = { sales: "soldValue", buys: "buyValue", compare: "verdict" };

// ---------- KPIs ----------
function delta(now, before, hasPrev, goodUp = true) {
  if (!hasPrev) return "";
  if (!before) return now ? `<span class="kpi-d">${icon("chevron-up", 14)} جديد مقارنة بالفترة السابقة</span>` : "";
  const pct = Math.round((now - before) / Math.abs(before) * 100);
  if (!pct) return `<span class="kpi-d">مثل الفترة السابقة</span>`;
  const up = pct > 0;
  return `<span class="kpi-d ${up === goodUp ? "good" : "bad"}">${icon(up ? "chevron-up" : "chevron-down", 14)} ${Math.abs(pct)}% عن الفترة السابقة</span>`;
}
const kpi = (label, value, extra = "", cls = "") => `<div class="win kpi ${cls}"><span class="kpi-l">${label}</span><span class="kpi-n fnum">${value}</span>${extra}</div>`;

function kpisHtml(mode, t, p, data, prevData, hasPrev, counts) {
  if (mode === "sales") return [
    kpi("قيمة المبيعات", money(t.soldValue), delta(t.soldValue, p?.soldValue, hasPrev)),
    kpi("الربح", money(t.profit), `<span class="kpi-s">${t.soldValue ? NF.format(Math.round(t.profit / t.soldValue * 1000) / 10) + "% من المبيعات" : ""}</span>` + delta(t.profit, p?.profit, hasPrev)),
    kpi("القطع المباعة", num(t.soldQty), delta(t.soldQty, p?.soldQty, hasPrev)),
    kpi("فواتير البيع", num(data.sales_bills), delta(data.sales_bills, prevData?.sales_bills, hasPrev)),
    kpi("المرتجعات", money(t.retValue), `<span class="kpi-s">${num(t.retQty)} قطعة</span>`),
  ];
  if (mode === "buys") return [
    kpi("كلفة المشتريات", money(t.buyValue), delta(t.buyValue, p?.buyValue, hasPrev, false)),
    kpi("القطع المشتراة", num(t.buyQty), delta(t.buyQty, p?.buyQty, hasPrev, false)),
    kpi("فواتير الشراء", num(data.buy_bills), delta(data.buy_bills, prevData?.buy_bills, hasPrev, false)),
    kpi("مرتجعات الشراء", money(t.bretValue)),
  ];
  return [
    kpi("كلفة المشتريات", money(t.buyValue), `<span class="kpi-s">ما دفعته في فواتير الشراء</span>`),
    kpi("قيمة المبيعات", money(t.soldValue)),
    kpi("كلفة ما بعته", money(t.soldCost), `<span class="kpi-s">سعر كلفة القطع التي خرجت فعلاً</span>`),
    kpi("شراء زائد", num(counts.over), "", "c-stagnant"),
    kpi("شراء أقل من البيع", num(counts.under), "", "c-soon"),
    kpi("متوازن", num(counts.ok), "", "c-ok"),
  ];
}

// the summary first: three big numbers and one line on what changed; the rest of the numbers and the notes fold away
function showSummary(el, cards, alert) {
  el.querySelector("#summary").innerHTML = `<div class="kpis kpis-hero">${cards.slice(0, 3).join("")}</div>${alert}`;
  el.querySelector("#kpis").innerHTML = cards.slice(3).join("");
  queueMicrotask(() => {   // the notes are written right after this
  const nNotes = el.querySelector("#notes").querySelectorAll(".card-note").length;
  el.querySelector(".trade-more .fold-note").textContent = [cards.length > 3 ? `${cards.length - 3} أرقام` : "", nNotes ? `${nNotes} ملاحظات` : ""].filter(Boolean).join(" · ") || "لا شيء إضافي";
  });
}

// ---------- render ----------
let token = 0;
async function draw(el, { fresh = false } = {}) {
  const p = params();
  const mode = MODES[p.get("mode")] ? p.get("mode") : "sales";
  const per = period(p);
  const store = p.get("store") ?? "";
  const sup = p.get("sup") ?? "";
  const cls = p.get("cls") ?? "";
  const user = mode === "sales" ? p.get("user") || "" : "";   // a seller narrows the sales view only
  const pct = state.data?.settings?.balance_pct ?? 50;
  const my = ++token;

  // controls reflect the URL
  el.querySelectorAll("[data-mode]").forEach((b) => { const on = b.dataset.mode === mode; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  el.querySelectorAll("[data-preset]").forEach((b) => { const on = b.dataset.preset === per.preset; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  el.querySelector("#t-from").value = per.from; el.querySelector("#t-to").value = per.to;
  el.querySelector("#t-store").value = store; el.querySelector("#t-sup").value = sup;
  const tc = el.querySelector("#t-cls");
  tc.innerHTML = classOptions(cls, { all: "كل التصنيفات" }); tc.value = cls;
  el.querySelector("#t-cls-l").hidden = mode === "users" || !mainClasses().length;
  el.querySelector("#verdicts").hidden = mode !== "compare";
  el.querySelector("#t-user-l").hidden = mode !== "sales";
  el.querySelector("#t-sup-l").hidden = mode === "users";

  let data, prevData;
  const prev = previous(per.from, per.to);
  try {
    [data, prevData] = await Promise.all([fetchTrade(per.from, per.to, store, user, fresh), fetchTrade(prev.from, prev.to, store, user, fresh)]);
  } catch (e) {
    if (/مقفل/.test(e.message)) { lockReports(); await loadReportLock().catch(() => {}); if (needsReportPass("trade")) return window.__renderRoute(); }
    el.querySelector(".tablewrap").innerHTML = `<div class="empty">${icon("alert", 32)}${esc(e.message)}</div>`;
    return;
  }
  if (my !== token || !document.contains(el.querySelector("#t-from"))) return;

  // sellers of the period (unfiltered list) fill the user picker
  const us = el.querySelector("#t-user");
  us.innerHTML = `<option value="">كل المستخدمين</option>` + [...new Set([...data.users.map((u) => u.user), ...(user ? [user] : [])])]
    .map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join("");
  us.value = user;
  const hasPrev0 = !!data.first_date && prev.from >= data.first_date;
  if (mode === "users") return drawUsers(el, data, prevData, hasPrev0, per, prev, store);

  const supOk = (code) => (sup === "" || (sup === "none" ? itemSupplierOf(code) === null : String(itemSupplierOf(code)) === sup)) && inClass(code, cls);
  let items = enrich(data.items).filter((x) => supOk(x.code));
  const prevItems = enrich(prevData.items).filter((x) => supOk(x.code));
  items.forEach((x) => { x.v = verdict(x, pct); });
  const hasPrev = !!data.first_date && prev.from >= data.first_date;
  if (mode === "classes") return drawClasses(el, items, prevItems, hasPrev, per, prev, store, cls);
  const t = totals(items), pt = totals(prevItems);
  const counts = { over: 0, under: 0, ok: 0 };
  items.forEach((x) => { if (x.v) counts[x.v]++; });

  const diff = t.soldValue - t.buyValue;
  const change = (now, before, word, goodUp = true) => {
    if (!hasPrev || !before) return `<div class="alert-line a-ok">${icon("info", 20)}<span>${word} في الفترة: <b class="fnum">${money(now)}</b></span></div>`;
    const pc = Math.round((now - before) / before * 100), up = pc >= 0;
    return `<div class="alert-line ${up === goodUp ? "a-ok" : "a-warn"}">${icon(up ? "trade" : "alert", 20)}<span>${word} ${up ? "أعلى" : "أقل"} من الفترة السابقة بـ <b class="fnum">${NF.format(Math.abs(pc))}%</b> (${money(now)} مقابل ${money(before)})</span></div>`;
  };
  const alert = mode === "compare"
    ? `<div class="alert-line ${counts.over > counts.under ? "a-warn" : "a-ok"}">${icon("moves", 20)}<span>اشتريت بـ <b class="fnum">${money(t.buyValue)}</b> وبعت بـ <b class="fnum">${money(t.soldValue)}</b> — ${diff >= 0 ? "المبيعات أكثر من المشتريات بـ" : "المشتريات أكثر من المبيعات بـ"} <b class="fnum">${money(Math.abs(diff))}</b></span></div>`
    : mode === "sales" ? change(t.soldValue, pt.soldValue, "المبيعات") : change(t.buyValue, pt.buyValue, "المشتريات", false);
  showSummary(el, kpisHtml(mode, t, pt, data, prevData, hasPrev, counts), alert);
  el.querySelector("#notes").innerHTML = [
    data.first_date && per.from < data.first_date ? `<div class="card-note n-hint">${icon("info", 18)}<span>الحركات المسجّلة في سبيدو تبدأ من ${fmtDate(data.first_date)} — الفترة المختارة تشمل أياماً قبلها بلا بيانات.</span></div>` : "",
    !hasPrev ? `<div class="card-note n-hint">${icon("info", 18)}<span>لا توجد بيانات كافية للفترة السابقة (${fmtDate(prev.from)} – ${fmtDate(prev.to)})، لذلك لا تظهر المقارنة بها.</span></div>` : "",
    user ? `<div class="card-note n-hint">${icon("user", 18)}<span>مبيعات «${esc(user)}» فقط.</span></div>` : "",
    store !== "" && mode !== "sales" ? `<div class="card-note n-hint">${icon("info", 18)}<span>المشتريات تُحسب على المخزن الذي استلمها في فاتورة الشراء — البضاعة المنقولة بين المخازن لا تُعدّ شراءً.</span></div>` : "",
    mode === "compare" ? `<div class="card-note n-hint">${icon("info", 18)}<span>«شراء زائد» أو «أقل من البيع» عندما يختلف الشراء عن البيع بأكثر من ${pct}% — تُغيَّر النسبة من الإعدادات.</span></div>` : "",
  ].join("");

  // table rows for this mode
  const vf = p.get("v") || "";
  el.querySelectorAll("[data-v]").forEach((b) => { const on = b.dataset.v === vf; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  if (mode === "sales") items = items.filter((x) => x.soldQty > 0 || x.ret_qty > 0);
  else if (mode === "buys") items = items.filter((x) => x.buyQty > 0 || x.bret_qty > 0);
  else items = items.filter((x) => x.v && (!vf || x.v === vf));
  const q = normalize(p.get("q") || ""), words = q ? q.split(" ") : [];
  if (words.length) items = items.filter((x) => { const s = normalize(`${x.name} ${x.code} ${x.barcodes.join(" ")}`); return words.every((w) => s.includes(w)); });

  const cols = columns(mode, t);
  const sort = cols.some((c) => c.key === p.get("sort")) ? p.get("sort") : DEFAULT_SORT[mode];
  const dir = p.get("dir") || (sort === "name" ? "asc" : sort === "verdict" ? "asc" : "desc");
  const col = cols.find((c) => c.key === sort);
  const val = col.val || ((x) => x[sort]);
  items.sort((a, b) => {
    const x = val(a), y = val(b);
    if (x === y) return b.soldValue + b.buyValue - (a.soldValue + a.buyValue);
    return (typeof x === "string" ? x.localeCompare(y, "ar") : x - y) * (dir === "asc" ? 1 : -1);
  });
  el._export = { mode, cols, items, per };
  const storeName = store === "" ? "كل المخازن" : state.data.stores.find((s) => String(s.code) === store)?.name || "";
  el.querySelector("#count").textContent = NF.format(items.length);
  el.querySelector("#tbl-title").textContent = mode === "sales" ? "أعلى المواد مبيعاً" : mode === "buys" ? "أعلى المواد شراءً" : "الشراء مقابل البيع";
  el.querySelector(".printtitle").textContent = `البيع والشراء — ${MODES[mode]}${user ? " — " + user : ""} — ${storeName} — ${fmtDate(per.from)} إلى ${fmtDate(per.to)}`;
  el.querySelector(".tablewrap").innerHTML = items.length ? `<table><thead><tr><th class="rank" aria-label="الترتيب">#</th>${cols.map((c) =>
      `<th data-key="${c.key}" class="${c.key === sort ? "sorted " + dir : ""}" aria-sort="${c.key === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort" aria-label="ترتيب حسب ${c.label}">${c.label}</button></th>`).join("")}</tr></thead>
    <tbody>${items.map((x, i) => `<tr><td class="num rank">${i + 1}</td>${cols.map((c) => c.cell(x)).join("")}</tr>`).join("")}</tbody></table>`
    : `<div class="empty">${icon("chart", 32)}لا توجد ${mode === "sales" ? "مبيعات" : mode === "buys" ? "مشتريات" : "حركة"} في هذه الفترة${words.length ? " تطابق البحث" : ""}</div>`;
  el.querySelectorAll(".tablewrap th[data-key]").forEach((th) => th.querySelector(".th-sort").onclick = () => {
    const pp = params(); const k = th.dataset.key;
    pp.set("dir", k === sort ? (dir === "asc" ? "desc" : "asc") : (k === "name" || k === "verdict" ? "asc" : "desc"));
    pp.set("sort", k); setParams(pp);
    Promise.resolve(draw(el)).then(() => el.querySelector(`.tablewrap th[data-key="${k}"] .th-sort`)?.focus());
  });
}

// ---------- sales and buying per classification (حسب التصنيف) ----------
// Without a class filter: one row per main class. With a main class chosen: one row per sub-class inside it.
function drawClasses(el, items, prevItems, hasPrev, per, prev, store, cls) {
  const p = params();
  const parent = cls !== "" && cls !== "0" && classById(Number(cls))?.parent_id == null ? Number(cls) : null;
  const keyOf = (code) => {
    const id = classOf(code);
    if (parent != null) return id === parent ? `m${parent}` : String(id);   // items put on the main class itself
    if (id == null) return "0";
    return String(classById(id).parent_id ?? id);
  };
  const label = (k) => (k === "0" ? "غير مصنّفة" : k.startsWith("m") ? `${classById(parent).name} (بلا فرعي)` : classById(Number(k))?.name || "");
  const group = (list) => {
    const g = new Map();
    for (const x of list) {
      const k = keyOf(x.code);
      const a = g.get(k) || { key: k, n: 0, soldQty: 0, soldValue: 0, profit: 0, buyValue: 0, buyQty: 0 };
      a.n++; a.soldQty += x.soldQty; a.soldValue += x.soldValue; a.profit += x.profit; a.buyValue += x.buyValue; a.buyQty += x.buyQty;
      g.set(k, a);
    }
    return g;
  };
  const now = group(items), before = group(prevItems);
  let rows = [...now.values()].map((r) => ({ ...r, code: "", name: label(r.key), prevValue: before.get(r.key)?.soldValue || 0 }));
  const t = totals(items), pt = totals(prevItems);
  const q = normalize(p.get("q") || "");
  if (q) rows = rows.filter((r) => normalize(r.name).includes(q));
  const pctOf = (v, all) => (all ? NF.format(Math.round(v / all * 1000) / 10) + "%" : "—");
  const cols = [
    { key: "name", label: parent != null ? `التصنيف الفرعي في «${esc(classById(parent).name)}»` : "التصنيف",
      cell: (r) => `<td class="name"><button type="button" class="linklike" data-cls="${r.key}">${esc(r.name)}</button><div class="sub">${num(r.n)} مادة${r.key === "0" ? " · صنّفها من «كل المواد»" : ""}</div></td>`, x: (r) => r.name },
    { key: "soldQty", label: "الكمية المباعة", cell: (r) => `<td class="num">${num(r.soldQty)}</td>`, x: (r) => r.soldQty },
    { key: "soldValue", label: "قيمة المبيعات", cell: (r) => `<td class="num"><b>${money(r.soldValue)}</b>${delta(r.soldValue, r.prevValue, hasPrev)}</td>`, x: (r) => r.soldValue },
    { key: "profit", label: "الربح", cell: (r) => `<td class="num ${r.profit < 0 ? "neg" : ""}">${money(r.profit)}${r.soldValue ? `<div class="sub">${NF.format(Math.round(r.profit / r.soldValue * 1000) / 10)}%</div>` : ""}</td>`, x: (r) => r.profit },
    { key: "buyValue", label: "كلفة المشتريات", cell: (r) => `<td class="num">${money(r.buyValue)}</td>`, x: (r) => r.buyValue },
    { key: "share", label: "من المبيعات", cell: (r) => `<td class="num">${pctOf(r.soldValue, t.soldValue)}</td>`, x: (r) => (t.soldValue ? r.soldValue / t.soldValue : 0) },
  ];
  const sort = cols.some((c) => c.key === p.get("sort")) ? p.get("sort") : "soldValue";
  const dir = p.get("dir") || (sort === "name" ? "asc" : "desc");
  const val = (r) => (sort === "share" ? r.soldValue : r[sort]);
  rows.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === "string" ? x.localeCompare(y, "ar") : x - y) * (dir === "asc" ? 1 : -1); });
  const top = [...rows].filter((r) => r.key !== "0").sort((a, b) => b.soldValue - a.soldValue)[0];
  const none = now.get("0");
  showSummary(el, [
    kpi("قيمة المبيعات", money(t.soldValue), delta(t.soldValue, pt.soldValue, hasPrev)),
    kpi("الربح", money(t.profit), `<span class="kpi-s">${t.soldValue ? NF.format(Math.round(t.profit / t.soldValue * 1000) / 10) + "% من المبيعات" : ""}</span>`),
    kpi("كلفة المشتريات", money(t.buyValue), delta(t.buyValue, pt.buyValue, hasPrev, false)),
    kpi(parent != null ? "تصنيفات فرعية" : "تصنيفات", num(rows.filter((r) => r.key !== "0").length)),
  ], !mainClasses().length
    ? `<div class="alert-line a-warn">${icon("layers", 20)}<span>لا توجد تصنيفات بعد — أضفها من «الإعدادات» ثم صنّف المواد من «كل المواد»</span></div>`
    : none && t.soldValue && none.soldValue / t.soldValue > 0.2 && parent == null
    ? `<div class="alert-line a-warn">${icon("alert", 20)}<span><b class="fnum">${pctOf(none.soldValue, t.soldValue)}</b> من المبيعات لمواد غير مصنّفة (${num(none.n)} مادة) — صنّفها لتكتمل الصورة</span></div>`
    : top ? `<div class="alert-line a-ok">${icon("layers", 20)}<span>«${esc(top.name)}» الأعلى مبيعاً: <b class="fnum">${money(top.soldValue)}</b> (${pctOf(top.soldValue, t.soldValue)} من المبيعات)</span></div>` : "");
  el.querySelector("#notes").innerHTML = [
    !hasPrev ? `<div class="card-note n-hint">${icon("info", 18)}<span>لا توجد بيانات كافية للفترة السابقة (${fmtDate(prev.from)} – ${fmtDate(prev.to)})، لذلك لا تظهر المقارنة بها.</span></div>` : "",
    `<div class="card-note n-hint">${icon("info", 18)}<span>اضغط اسم التصنيف لترى ما بداخله. التصنيفات تُدار من «الإعدادات».</span></div>`,
  ].join("");
  el._export = { mode: "classes", cols, items: rows, per };
  const storeName = store === "" ? "كل المخازن" : state.data.stores.find((s) => String(s.code) === store)?.name || "";
  el.querySelector("#count").textContent = NF.format(rows.length);
  el.querySelector("#tbl-title").textContent = parent != null ? `داخل «${classById(parent).name}»` : "المبيعات والمشتريات حسب التصنيف";
  el.querySelector(".printtitle").textContent = `البيع والشراء — حسب التصنيف${parent != null ? " — " + classById(parent).name : ""} — ${storeName} — ${fmtDate(per.from)} إلى ${fmtDate(per.to)}`;
  el.querySelector(".tablewrap").innerHTML = rows.length ? `<table><thead><tr><th class="rank" aria-label="الترتيب">#</th>${cols.map((c) =>
      `<th data-key="${c.key}" class="${c.key === sort ? "sorted " + dir : ""}" aria-sort="${c.key === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort">${c.label}</button></th>`).join("")}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td class="rank">${i + 1}</td>${cols.map((c) => c.cell(r)).join("")}</tr>`).join("")}</tbody></table>`
    : `<div class="empty">${icon("layers", 32)}لا توجد حركة في هذه الفترة</div>`;
  el.querySelectorAll(".tablewrap th[data-key]").forEach((th) => th.querySelector(".th-sort").onclick = () => {
    const pp = params(); const k = th.dataset.key;
    pp.set("dir", k === sort ? (dir === "asc" ? "desc" : "asc") : (k === "name" ? "asc" : "desc"));
    pp.set("sort", k); setParams(pp); draw(el);
  });
}

// ---------- sales per user (حسب المستخدم) ----------
function drawUsers(el, data, prevData, hasPrev, per, prev, store) {
  const p = params();
  const prevBy = Object.fromEntries((prevData.users || []).map((u) => [u.user, u]));
  let rows = data.users.map((u) => {
    const value = u.sold_value - u.ret_value, cost = u.sold_cost - u.ret_cost;
    const pu = prevBy[u.user];
    return { ...u, value, profit: value - cost, avg: u.bills ? value / u.bills : 0, prevValue: pu ? pu.sold_value - pu.ret_value : 0 };
  });
  const all = rows.reduce((a, r) => a + r.value, 0);
  const allBills = rows.reduce((a, r) => a + r.bills, 0);
  const q = normalize(p.get("q") || "");
  if (q) rows = rows.filter((r) => normalize(r.user).includes(q));
  const cols = [
    { key: "user", label: "المستخدم", cell: (r) => `<td class="name"><button type="button" class="linklike" data-user="${esc(r.user)}">${esc(r.user)}</button><div class="sub">اضغط لرؤية مواده الأكثر بيعاً</div></td>`, x: (r) => r.user },
    { key: "bills", label: "فواتير البيع", cell: (r) => `<td class="num">${num(r.bills)}</td>`, x: (r) => r.bills },
    { key: "value", label: "قيمة المبيعات", cell: (r) => `<td class="num"><b>${money(r.value)}</b>${delta(r.value, r.prevValue, hasPrev)}</td>`, x: (r) => r.value },
    { key: "profit", label: "الربح", cell: (r) => `<td class="num ${r.profit < 0 ? "neg" : ""}">${money(r.profit)}${r.value ? `<div class="sub">${NF.format(Math.round(r.profit / r.value * 1000) / 10)}%</div>` : ""}</td>`, x: (r) => r.profit },
    { key: "avg", label: "متوسط الفاتورة", cell: (r) => `<td class="num">${money(r.avg)}</td>`, x: (r) => r.avg },
    { key: "ret_value", label: "المرتجعات", cell: (r) => `<td class="num ${r.ret_value ? "" : "zero"}">${r.ret_value ? money(r.ret_value) : "—"}</td>`, x: (r) => r.ret_value },
    { key: "share", label: "من المجموع", cell: (r) => `<td class="num">${all ? NF.format(Math.round(r.value / all * 1000) / 10) + "%" : "—"}</td>`, x: (r) => (all ? r.value / all : 0) },
  ];
  const sort = cols.some((c) => c.key === p.get("sort")) ? p.get("sort") : "value";
  const dir = p.get("dir") || (sort === "user" ? "asc" : "desc");
  const val = (r) => (sort === "share" ? r.value : r[sort]);
  rows.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === "string" ? x.localeCompare(y, "ar") : x - y) * (dir === "asc" ? 1 : -1); });
  const top = [...rows].sort((a, b) => b.value - a.value)[0];
  showSummary(el, [
    kpi("قيمة المبيعات", money(all)),
    kpi("فواتير البيع", num(allBills)),
    kpi("متوسط الفاتورة", money(allBills ? all / allBills : 0)),
    kpi("أعلى مستخدم", top ? esc(top.user) : "—", top && all ? `<span class="kpi-s">${NF.format(Math.round(top.value / all * 1000) / 10)}% من المبيعات</span>` : "", "kpi-text"),
  ], top && all ? `<div class="alert-line a-ok">${icon("user", 20)}<span>«${esc(top.user)}» باع أكثر من الجميع: <b class="fnum">${money(top.value)}</b> من <b class="fnum">${money(all)}</b></span></div>` : "");
  el.querySelector("#notes").innerHTML = [
    !hasPrev ? `<div class="card-note n-hint">${icon("info", 18)}<span>لا توجد بيانات كافية للفترة السابقة (${fmtDate(prev.from)} – ${fmtDate(prev.to)})، لذلك لا تظهر المقارنة بها.</span></div>` : "",
    `<div class="card-note n-hint">${icon("info", 18)}<span>المستخدم هو صاحب حساب سبيدو الذي أنشأ فاتورة البيع. حسابا «امير» و«امير عمار» يُعرضان كشخص واحد.</span></div>`,
  ].join("");
  el._export = { mode: "users", cols, items: rows, per };
  const storeName = store === "" ? "كل المخازن" : state.data.stores.find((s) => String(s.code) === store)?.name || "";
  el.querySelector("#count").textContent = NF.format(rows.length);
  el.querySelector("#tbl-title").textContent = "المبيعات حسب المستخدم";
  el.querySelector(".printtitle").textContent = `البيع والشراء — حسب المستخدم — ${storeName} — ${fmtDate(per.from)} إلى ${fmtDate(per.to)}`;
  el.querySelector(".tablewrap").innerHTML = rows.length ? `<table><thead><tr><th class="rank" aria-label="الترتيب">#</th>${cols.map((c) =>
      `<th data-key="${c.key}" class="${c.key === sort ? "sorted " + dir : ""}" aria-sort="${c.key === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort" aria-label="ترتيب حسب ${c.label}">${c.label}</button></th>`).join("")}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td class="num rank">${i + 1}</td>${cols.map((c) => c.cell(r)).join("")}</tr>`).join("")}</tbody>
    <tfoot><tr><th></th><th>المجموع</th><th class="num">${num(allBills)}</th><th class="num">${money(all)}</th><th></th><th></th><th></th><th></th></tr></tfoot></table>`
    : `<div class="empty">${icon("user", 32)}لا توجد مبيعات في هذه الفترة</div>`;
  el.querySelectorAll(".tablewrap th[data-key]").forEach((th) => th.querySelector(".th-sort").onclick = () => {
    const pp = params(); const k = th.dataset.key;
    pp.set("dir", k === sort ? (dir === "asc" ? "desc" : "asc") : (k === "user" ? "asc" : "desc"));
    pp.set("sort", k); setParams(pp);
    Promise.resolve(draw(el)).then(() => el.querySelector(`.tablewrap th[data-key="${k}"] .th-sort`)?.focus());
  });
}

// ---------- one item's invoices in the period ----------
const KIND = { sale: "بيع", sale_return: "مرتجع بيع", buy: "شراء", buy_return: "مرتجع شراء" };
async function openItem(el, code) {
  const p = params(); const per = period(p); const store = p.get("store") ?? "";
  const qs = new URLSearchParams({ from: per.from, to: per.to }); if (store !== "") qs.set("store", store);
  const name = rowOf(code)?.name || `مادة ${code}`;
  document.querySelector(".tr-dlg")?.remove(); document.querySelector(".tr-back")?.remove();
  const back = Object.assign(document.createElement("div"), { className: "tr-back" });
  const box = document.createElement("section");
  box.className = "win tr-dlg"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-labelledby", "trd-title");
  box.innerHTML = `<div class="win-head"><h2 id="trd-title">${esc(name)}</h2><span class="win-count">${fmtDate(per.from)} – ${fmtDate(per.to)}</span>
      <button type="button" class="icon-btn ghost win-act" data-close aria-label="إغلاق" title="إغلاق (Esc)">${icon("x", 18)}</button></div>
    <div class="tablewrap"><div class="empty">جارِ التحميل…</div></div>
    <div class="tr-dlg-foot"><a href="#/item/${code}" class="link">${icon("forward", 16)} فتح بطاقة المادة</a></div>`;
  document.body.append(back, box);
  const close = () => { box.remove(); back.remove(); removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  addEventListener("keydown", onKey);
  back.onclick = close; box.querySelector("[data-close]").onclick = close;
  box.querySelector(".tr-dlg-foot a").onclick = close;
  box.querySelector("[data-close]").focus();
  try {
    const rows = await (await api(`/api/trade/item/${code}?${qs}`, { headers: { "X-Report-Pass": encodeURIComponent(reportPass()) } })).json();
    const stores = Object.fromEntries(state.data.stores.map((s) => [s.code, s.name]));
    box.querySelector(".tablewrap").innerHTML = rows.length ? `<table><thead><tr><th>التاريخ</th><th>النوع</th><th>الفاتورة</th><th>المخزن</th><th>المستخدم</th><th>الكمية</th><th>سعر القطعة</th><th>الإجمالي</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="k-${r.kind}"><td>${fmtDate(r.date)}</td><td><span class="chip ${r.kind.startsWith("sale") ? "c-ok" : "c-new"}">${KIND[r.kind]}</span></td>
        <td class="num">${esc(r.bill || "—")}${r.party ? `<div class="sub">${esc(r.party)}</div>` : ""}</td><td>${esc(stores[r.store] || "—")}</td>
        <td>${esc(r.user || "—")}${r.edited_by ? `<div class="sub edited" title="عُدّلت الفاتورة بعد إنشائها">${icon("edit", 13)} عدّلها ${esc(r.edited_by)}</div>` : ""}</td>
        <td class="num">${num(r.qty)}</td><td class="num">${r.qty ? money(r.value / r.qty) : "—"}</td><td class="num"><b>${money(r.value)}</b></td></tr>`).join("")}</tbody></table>`
      : `<div class="empty">لا توجد فواتير لهذه المادة في الفترة</div>`;
  } catch (e) { box.querySelector(".tablewrap").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

function render(el) {
  const stores = state.data.stores;
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">البيع والشراء</h1><p class="ph-sub">أعلى المواد مبيعاً وشراءً في فترة تختارها، وهل يتناسب الشراء مع البيع</p></div>
      <div class="ph-actions noprint">
        <button id="export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
        <button id="print">${icon("printer", 18)}<span>طباعة</span></button>
        <button id="lockr" class="secondary" hidden>${icon("lock", 18)}<span>قفل التقرير</span></button>
      </div>
    </header>
    <div class="printtitle"></div>
    <section class="win trade-tools noprint" aria-label="خيارات التقرير">
      <div class="win-body">
        <div class="seg trade-modes" role="group" aria-label="نوع التقرير">${Object.entries(MODES).map(([k, l]) =>
          `<button type="button" class="pill" data-mode="${k}" aria-pressed="false">${icon(MODE_ICON[k], 18)}<span>${l}</span></button>`).join("")}</div>
        <div class="trade-row">
          <div class="pills" role="group" aria-label="الفترة">${Object.entries(PRESETS).map(([k, l]) => `<button type="button" class="pill" data-preset="${k}" aria-pressed="false">${l}</button>`).join("")}</div>
          <div class="trade-dates"><label>من <input type="date" id="t-from"></label><label>إلى <input type="date" id="t-to"></label></div>
        </div>
        <div class="trade-row">
          <label class="trade-sel">المخزن <select id="t-store"><option value="">كل المخازن</option>${stores.map((s) => `<option value="${s.code}">${esc(s.name)}</option>`).join("")}</select></label>
          <label class="trade-sel" id="t-user-l">المستخدم <select id="t-user"><option value="">كل المستخدمين</option></select></label>
          <label class="trade-sel" id="t-cls-l">التصنيف <select id="t-cls"></select></label>
          <label class="trade-sel" id="t-sup-l">المورد <select id="t-sup"><option value="">كل الموردين</option>${state.suppliers.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}<option value="none">بدون مورد</option></select></label>
          <div class="pills" id="verdicts" role="group" aria-label="الحكم" hidden>
            <button type="button" class="pill" data-v="">الكل</button>${Object.entries(VERDICT).map(([k, v]) => `<button type="button" class="pill" data-v="${k}">${v.label}</button>`).join("")}</div>
        </div>
      </div>
    </section>
    <div id="summary"></div>
    <div class="trade-more">${fold("trade-more", "أرقام أخرى وملاحظات", `<div class="kpis" id="kpis"></div><div id="notes" class="cost-notes"></div>`, { ic: "info", note: " " })}</div>
    <section class="win rep">
      <div class="win-head"><h2 id="tbl-title">المواد</h2><span class="win-count" id="count">0</span></div>
      <div class="rep-search noprint"><span class="rs-ic">${icon("search", 20)}</span>
        <input class="search" id="q" type="search" aria-label="بحث في المواد بالاسم أو الباركود أو الرقم" placeholder="ابحث باسم المادة أو الباركود أو الرقم…" autocomplete="off"></div>
      <div class="tablewrap"><div class="empty">جارِ التحميل…</div></div>
    </section>`;
  const set = (k, v, also = {}) => {
    const pp = params();
    if (v === "" || v == null) pp.delete(k); else pp.set(k, v);
    for (const [a, b] of Object.entries(also)) if (b == null) pp.delete(a); else pp.set(a, b);
    setParams(pp); draw(el);
  };
  el.querySelector(".trade-modes").onclick = (e) => { const b = e.target.closest("[data-mode]"); if (b) set("mode", b.dataset.mode, { sort: null, dir: null, v: null, user: b.dataset.mode === "sales" ? params().get("user") : null }); };
  el.querySelectorAll("[data-preset]").forEach((b) => b.onclick = () => set("p", b.dataset.preset, { from: null, to: null }));
  const dates = () => {
    const a = el.querySelector("#t-from").value, b = el.querySelector("#t-to").value;
    if (a && b && a <= b) set("p", "custom", { from: a, to: b });
  };
  el.querySelector("#t-from").onchange = dates; el.querySelector("#t-to").onchange = dates;
  el.querySelector("#t-store").onchange = (e) => set("store", e.target.value);
  el.querySelector("#t-sup").onchange = (e) => set("sup", e.target.value);
  el.querySelector("#t-cls").onchange = (e) => set("cls", e.target.value);
  el.querySelector("#t-user").onchange = (e) => set("user", e.target.value);
  el.querySelector("#verdicts").onclick = (e) => { const b = e.target.closest("[data-v]"); if (b) set("v", b.dataset.v); };
  el.querySelector(".tablewrap").onclick = (e) => {
    const u = e.target.closest("[data-user]"); if (u) return set("mode", "sales", { user: u.dataset.user, sort: null, dir: null, q: null });
    const c = e.target.closest("[data-cls]");
    if (c) {   // a main class opens its sub-classes; a sub-class (or «غير مصنّفة») opens its items
      const k = c.dataset.cls, id = k.startsWith("m") ? k.slice(1) : k;
      const isMain = k !== "0" && !k.startsWith("m") && classById(Number(k))?.parent_id == null && subClasses(Number(k)).length;
      return isMain ? set("cls", id, { sort: null, dir: null, q: null }) : set("mode", "sales", { cls: id, sort: null, dir: null, q: null });
    }
    const b = e.target.closest("[data-open]"); if (b) openItem(el, Number(b.dataset.open));
  };
  const q = el.querySelector("#q"); q.value = params().get("q") || "";
  let tm; q.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(() => set("q", q.value.trim() ? q.value : ""), 150); });
  el.querySelector("#lockr").hidden = !(state.reportLock.set && state.reportLock.locked.includes("trade"));
  el.querySelector("#lockr").onclick = () => { lockReports(); cache.clear(); window.__renderRoute(); };
  el.querySelector("#print").onclick = () => window.print();
  bindFolds(el);
  el.querySelector("#export").onclick = () => {
    const { mode, cols, items, per } = el._export || {}; if (!cols) return;
    exportXlsx(`البيع والشراء - ${MODES[mode]} - ${per.from} إلى ${per.to}`, ["الترتيب", "رقم", ...cols.map((c) => c.label)],
      items.map((x, i) => [i + 1, x.code, ...cols.map((c) => c.x(x))]));
  };
  cache.clear();
  draw(el);
}

export default {
  render,
  onData: (el) => { if (!needsReportPass("trade") && el.querySelector("#t-from")) { cache.clear(); draw(el, { fresh: true }); } },
  onParams: (el) => { if (el.querySelector("#t-from")) draw(el); },
  onClasses: (el) => { if (el.querySelector("#t-from")) draw(el); },
};
