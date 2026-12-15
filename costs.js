// كلف — value of the stock on hand at cost price, overall or per store.
// Prices come from /api/costs (kept apart from /api/items so a locked report stays closed on the server too).
import { state, api, esc, exportXlsx, fmtDate, today, reportPass, lockReports, needsReportPass, loadReportLock, setParams, inClass, classOptions, classPath, mainClasses, NO_CLASS } from "./core.js";
import { normalize } from "./normalize.js";
import { icon } from "./icons.js";

// Money is shown in full (no "1.2M"): these totals are read as amounts.
const NF = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const money = (n) => (n === null || n === undefined ? "—" : NF.format(n));
let prices = null;   // Map code -> { cost, sale }

const params = () => new URLSearchParams(location.hash.split("?")[1] || "");
// «كل المخازن» adds the stock available in each store, so the store windows add up to it
// (a negative balance in one store — an entry error — doesn't cancel stock that is really on a shelf elsewhere).
const qtyIn = (r, store) => (store === ""
  ? Object.values(r.stores).reduce((a, q) => a + Math.max(0, q || 0), 0)
  : r.stores[store] || 0);

// Items counted: real stock (> 0) in the chosen store; abnormal quantities (barcode typed as qty) are left out.
function build(store) {
  const cls = params().get("cls") ?? "";
  const all = state.data.rows.filter((r) => inClass(r.code, cls)).map((r) => {
    const p = prices.get(r.code) || { cost: 0, sale: 0 };
    const qty = qtyIn(r, store);
    return { r, qty, cost: p.cost, sale: p.sale, value: qty * p.cost, saleValue: qty * p.sale };
  });
  return {
    rows: all.filter((x) => x.qty > 0 && !x.r.abnormal),
    abnormal: all.filter((x) => x.qty > 0 && x.r.abnormal).length,
    negative: state.data.rows.filter((r) => (store === "" ? Object.values(r.stores).some((q) => q < 0) : (r.stores[store] || 0) < 0)).length,
  };
}

function sortRows(rows, key, dir) {
  const m = dir === "asc" ? 1 : -1;
  const v = (x) => (key === "name" ? x.r.name : x[key]);
  return [...rows].sort((a, b) => {
    const x = v(a), y = v(b);
    if (x === y) return a.r.name.localeCompare(b.r.name, "ar");
    return (typeof x === "string" ? x.localeCompare(y, "ar") : x - y) * m;
  });
}

const COLS = [
  ["name", "المادة"], ["qty", "الكمية المتوفرة"], ["cost", "كلفة القطعة"], ["value", "إجمالي الكلفة"], ["sale", "سعر بيع القطعة"],
];

function draw(el) {
  const p = params();
  const store = p.get("store") ?? "";
  const sort = p.get("sort") || "value";
  const dir = p.get("dir") || (sort === "name" ? "asc" : "desc");
  const q = normalize(p.get("q") || "");
  const words = q ? q.split(" ") : [];

  // per-store totals (always over every store, for the summary windows)
  const stores = state.data.stores;
  const per = stores.map((s) => ({ s, ...sumOf(build(String(s.code)).rows) }));
  const totalAll = sumOf(build("").rows);
  el.querySelector("#storewins").innerHTML = [
    { key: "", name: "كل المخازن", ...totalAll },
    ...per.map((x) => ({ key: String(x.s.code), name: x.s.name, value: x.value, n: x.n, saleValue: x.saleValue })),
  ].map((w) => `<button type="button" class="win kpi cost-store ${w.key === store ? "on" : ""}" data-store="${w.key}" aria-pressed="${w.key === store}">
      <span class="kpi-l">${esc(w.name)}</span><span class="kpi-n fnum">${money(w.value)}</span>
      <span class="kpi-s">${NF.format(w.n)} مادة · بسعر البيع ${money(w.saleValue)}</span></button>`).join("");

  const { rows: base, abnormal, negative } = build(store);
  const filtered = words.length ? base.filter((x) => {
    const t = normalize(`${x.r.name} ${x.r.code} ${x.r.barcodes.join(" ")}`);
    return words.every((w) => t.includes(w));
  }) : base;
  const rows = sortRows(filtered, sort, dir);
  el._rows = rows;
  const sum = sumOf(rows);
  const noCost = rows.filter((x) => !x.cost).length;
  const storeName = store === "" ? "كل المخازن" : stores.find((s) => String(s.code) === store)?.name || "";

  el.querySelector("#count").textContent = NF.format(rows.length);
  const clsV = p.get("cls") ?? "", clsName = clsV === "" ? "" : clsV === NO_CLASS ? "غير مصنّفة" : classPath(Number(clsV));
  el.querySelector("#tbl-title").textContent = `المواد — ${storeName}${clsName ? " — " + clsName : ""}`;
  el.querySelector(".printtitle").textContent = `كلف — ${storeName}${clsName ? " — " + clsName : ""} — ${fmtDate(today())}`;
  const cs = el.querySelector("#c-cls");
  if (cs) { cs.innerHTML = classOptions(clsV, { all: "كل التصنيفات" }); cs.value = clsV; el.querySelector("#c-cls-l").hidden = !mainClasses().length; }
  el.querySelector("#notes").innerHTML = [
    noCost ? `<div class="card-note n-warn">${icon("alert", 18)}<span>${NF.format(noCost)} مادة متوفرة بلا سعر كلفة في سبيدو — قيمتها محسوبة صفراً.</span></div>` : "",
    abnormal ? `<div class="card-note n-hint">${icon("info", 18)}<span>استُبعدت ${NF.format(abnormal)} مادة كميتها غير طبيعية (غالباً باركود في خانة الكمية).</span></div>` : "",
    negative ? `<div class="card-note n-hint">${icon("info", 18)}<span>${NF.format(negative)} مادة لها رصيد سالب${store === "" ? " في أحد المخازن" : ""} — الرصيد السالب لا يُحسب (خطأ إدخال في سبيدو).</span></div>` : "",
  ].join("");

  el.querySelector(".tablewrap").innerHTML = rows.length ? `<table><thead><tr>${COLS.map(([k, l]) =>
      `<th data-key="${k}" class="${k === sort ? "sorted " + dir : ""}" aria-sort="${k === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort" aria-label="ترتيب حسب ${l}">${l}</button></th>`).join("")}</tr></thead>
    <tbody>${rows.map((x) => `<tr>
      <td class="name"><a href="#/item/${x.r.code}">${esc(x.r.name) || "<i class=muted>بدون اسم</i>"}</a><div class="sub">${x.r.code}</div></td>
      <td class="num">${NF.format(x.qty)}</td>
      <td class="num ${x.cost ? "" : "zero"}">${x.cost ? money(x.cost) : "—"}</td>
      <td class="num"><b>${money(x.value)}</b></td>
      <td class="num ${x.sale ? "" : "zero"}">${x.sale ? money(x.sale) : "—"}</td></tr>`).join("")}</tbody>
    <tfoot><tr><th>المجموع (${NF.format(rows.length)} مادة)</th><th class="num">${NF.format(sum.qty)}</th><th></th>
      <th class="num">${money(sum.value)}</th><th class="num muted">${money(sum.saleValue)}</th></tr></tfoot></table>`
    : `<div class="empty">${icon("coins", 32)}لا توجد مواد متوفرة ${words.length ? "تطابق البحث" : "في هذا المخزن"}</div>`;

  el.querySelectorAll(".tablewrap th[data-key]").forEach((th) => th.querySelector(".th-sort").onclick = () => {
    const pp = params(); const k = th.dataset.key;
    pp.set("dir", k === sort ? (dir === "asc" ? "desc" : "asc") : (k === "name" ? "asc" : "desc"));
    pp.set("sort", k); setParams(pp); draw(el);
    el.querySelector(`.tablewrap th[data-key="${k}"] .th-sort`)?.focus();
  });
}

function sumOf(rows) {
  return rows.reduce((a, x) => ({ n: a.n + 1, qty: a.qty + x.qty, value: a.value + x.value, saleValue: a.saleValue + x.saleValue }),
    { n: 0, qty: 0, value: 0, saleValue: 0 });
}

async function loadPrices() {
  const res = await api("/api/costs", { headers: { "X-Report-Pass": encodeURIComponent(reportPass()) } });
  prices = new Map((await res.json()).map((x) => [x.code, x]));
}

async function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">كلف</h1><p class="ph-sub">قيمة البضاعة المتوفرة بسعر كلفتها — اختر مخزناً لترى قيمة بضاعته</p></div>
      <div class="ph-actions noprint">
        <button id="export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
        <button id="print">${icon("printer", 18)}<span>طباعة</span></button>
        <button id="lockr" class="secondary" hidden>${icon("lock", 18)}<span>قفل التقرير</span></button>
      </div>
    </header>
    <div class="printtitle"></div>
    <div class="cost-filter noprint"><label class="trade-sel" id="c-cls-l" hidden>التصنيف <select id="c-cls"></select></label></div>
    <div class="kpis cost-stores noprint" id="storewins" role="group" aria-label="اختر المخزن"></div>
    <div id="notes" class="cost-notes"></div>
    <section class="win rep">
      <div class="win-head"><h2 id="tbl-title">المواد</h2><span class="win-count" id="count">0</span></div>
      <div class="rep-search noprint"><span class="rs-ic">${icon("search", 20)}</span>
        <input class="search" id="q" type="search" aria-label="بحث في المواد بالاسم أو الباركود أو الرقم" placeholder="ابحث باسم المادة أو الباركود أو الرقم…" autocomplete="off"></div>
      <div class="tablewrap"><div class="empty">جارِ تحميل الأسعار…</div></div>
    </section>`;
  const q = el.querySelector("#q");
  q.value = params().get("q") || "";
  try { await loadPrices(); }
  catch (e) {
    el.querySelector(".tablewrap").innerHTML = `<div class="empty">${icon("lock", 32)}${esc(e.message)}</div>`;
    if (/مقفل/.test(e.message)) {          // the password changed or the report was locked meanwhile: ask again
      lockReports();
      await loadReportLock().catch(() => {});
      if (needsReportPass("costs")) window.__renderRoute();
    }
    return;
  }
  if (!document.contains(q)) return;
  el.querySelector("#lockr").hidden = !(state.reportLock.set && state.reportLock.locked.includes("costs"));
  el.querySelector("#lockr").onclick = () => { lockReports(); window.__renderRoute(); };
  el.querySelector("#storewins").onclick = (e) => {
    const b = e.target.closest("[data-store]"); if (!b) return;
    const pp = params();
    if (b.dataset.store === "") pp.delete("store"); else pp.set("store", b.dataset.store);
    setParams(pp); draw(el);
  };
  let t;
  q.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const pp = params();
      if (q.value.trim()) pp.set("q", q.value); else pp.delete("q");
      setParams(pp); draw(el);
    }, 120);
  });
  el.querySelector("#export").onclick = () => {
    const store = params().get("store") ?? "";
    const name = store === "" ? "كل المخازن" : state.data.stores.find((s) => String(s.code) === store)?.name || "";
    exportXlsx(`كلف - ${name}`, ["رقم", ...COLS.map((c) => c[1]), "إجمالي سعر البيع"],
      el._rows.map((x) => [x.r.code, x.r.name, x.qty, x.cost, x.value, x.sale, x.saleValue]));
  };
  el.querySelector("#print").onclick = () => window.print();
  el.querySelector("#c-cls").onchange = (e) => { const pp = params(); if (e.target.value === "") pp.delete("cls"); else pp.set("cls", e.target.value); setParams(pp); draw(el); };
  draw(el);
}

export default {
  render,
  onClasses: (el) => { if (prices && el.querySelector("#c-cls")) draw(el); },
  onData: async (el) => {
    if (needsReportPass("costs")) return;
    try { await loadPrices(); } catch { return; }   // prices changed in Speedo are picked up with the rest
    if (el.querySelector("#storewins")) draw(el);
  },
  onParams: (el) => { if (el.querySelector("#storewins")) draw(el); },
};
