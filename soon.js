import { state, STATUS, fmt, numCell, esc, chip, fmtDate, exportXlsx, today } from "./core.js";
import { icon } from "./icons.js";

const RANK = { out: 0, soon: 1, low: 2 };

function rowsFor(includeLow) {
  return state.data.rows
    .filter((r) => r.active && !r.hidden && (r.status === "out" || r.status === "soon" || (includeLow && r.status === "low")))
    .filter((r) => r.status !== "out" || r.sold_30 > 0)          // نافدة ولا تباع: ليست أولوية طلب
    .sort((a, b) => RANK[a.status] - RANK[b.status] || (a.days_left ?? 0) - (b.days_left ?? 0) || b.daily_rate - a.daily_rate);
}

function table(el) {
  const includeLow = el.querySelector("#low").checked;
  const rows = rowsFor(includeLow);
  const stores = state.data.stores;
  el.querySelector("#count").textContent = rows.length;
  const n = (st) => rows.filter((r) => r.status === st).length;
  el.querySelector("#k-all").textContent = fmt(rows.length);
  el.querySelector("#k-out").textContent = fmt(n("out"));
  el.querySelector("#k-soon").textContent = fmt(n("soon"));
  el.querySelector("#k-low").textContent = fmt(n("low"));
  el.querySelector("#k-qty").textContent = fmt(rows.reduce((a, r) => a + (r.reorder_qty || 0), 0));
  el.querySelector(".tablewrap").innerHTML = rows.length ? `<table><thead><tr>
      <th>المادة</th><th>الحالة</th>${stores.map((s) => `<th>${esc(s.name)}</th>`).join("")}<th>الإجمالي</th><th>سعر البيع</th>
      <th>بيع يومي</th><th>تكفي (يوم)</th><th>الكمية المقترحة</th><th>ملاحظة</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td class="name"><a href="#/item/${r.code}">${esc(r.name)}</a><div class="sub">${r.code}</div></td>
      <td>${chip(r.status)}</td>${stores.map((s) => numCell(r.stores[s.code] || 0)).join("")}
      <td class="num"><b>${fmt(r.total)}</b></td><td class="num sale-cell">${r.sale_price ? fmt(r.sale_price) : "—"}</td>${numCell(r.daily_rate)}
      <td class="num">${r.days_left === null ? "—" : fmt(r.days_left)}</td>
      <td class="num"><b style="font-size:15px">${fmt(r.reorder_qty)}</b></td>
      <td class="hint">${r.transfer_hint ? icon("moves", 14) + " " + esc(r.transfer_hint) : ""}</td></tr>`).join("")}</tbody></table>`
    : `<div class="empty">${icon("check-circle", 32)}لا توجد مواد ستنفد قريباً</div>`;
  el._rows = rows;
}

function render(el) {
  const s = state.data.settings;
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">ستنفد قريباً — قائمة الطلب</h1>
        <p class="ph-sub noprint">المواد النافدة أو التي تكفي ${s.soon_days} أيام أو أقل حسب سرعة بيعها في آخر ${s.rate_days} يوماً.
          الكمية المقترحة تغطي ${s.cover_days} يوماً. إذا ظهرت ملاحظة «متوفر في» فالأفضل نقلها من ذلك المخزن بدل الشراء.</p></div>
      <div class="ph-actions noprint">
        <button id="export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
        <button class="primary" id="print">${icon("printer", 18).replace('class="ic"', 'class="ic ic-lime"')}<span>طباعة قائمة الطلب</span></button>
      </div>
    </header>
    <div class="printtitle">قائمة طلب — ${fmtDate(today())}</div>
    <div class="kpis noprint kpis-5">
      <div class="win kpi"><span class="kpi-l">مواد تحتاج طلب أو نقل</span><span class="kpi-n fnum" id="k-all">0</span></div>
      <div class="win kpi c-out"><span class="kpi-l">نافدة وتُباع</span><span class="kpi-n fnum" id="k-out">0</span></div>
      <div class="win kpi c-soon"><span class="kpi-l">ستنفد قريباً</span><span class="kpi-n fnum" id="k-soon">0</span></div>
      <div class="win kpi c-low"><span class="kpi-l">منخفضة (إن أُضيفت)</span><span class="kpi-n fnum" id="k-low">0</span></div>
      <div class="win kpi"><span class="kpi-l">مجموع الكميات المقترحة</span><span class="kpi-n fnum" id="k-qty">0</span></div>
    </div>
    <section class="win rep">
      <div class="win-head">
        <h2>قائمة الطلب</h2><span class="win-count" id="count">0</span>
        <label class="check noprint win-act"><input type="checkbox" id="low"> أضف المنخفضة (تكفي أقل من ${s.low_days} يوماً)</label>
      </div>
      <div class="tablewrap"></div>
    </section>`;
  el.querySelector("#low").onchange = () => table(el);
  el.querySelector("#print").onclick = () => window.print();
  el.querySelector("#export").onclick = () => exportXlsx("قائمة طلب",
    ["رقم", "المادة", "الحالة", ...state.data.stores.map((s) => s.name), "الإجمالي", "سعر البيع", "بيع يومي", "تكفي (يوم)", "الكمية المقترحة", "ملاحظة"],
    el._rows.map((r) => [r.code, r.name, STATUS[r.status].label, ...state.data.stores.map((s) => r.stores[s.code] || 0), r.total, r.sale_price ?? "", r.daily_rate, r.days_left ?? "", r.reorder_qty, r.transfer_hint || ""]));
  table(el);
}

export default { render, onData: (el) => table(el) };
