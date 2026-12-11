import { getJSON, fmt, esc, fmtDate, exportXlsx, today, localISO, parseHash, setParams } from "./core.js";
import { icon } from "./icons.js";

const TYPES = [[2, "بيع"], [1, "مرتجع بيع"], [21, "شراء"], [22, "مرتجع شراء"], [4, "نقل مخزني"], [25, "تلف"], [24, "تصحيح"]];
const GROUPS = { item: "حسب المادة", day: "حسب اليوم", store: "حسب المخزن" };

async function load(el) {
  const f = el.querySelector("#mv-from").value, t = el.querySelector("#mv-to").value;
  const g = el.querySelector("#mv-group").value;
  const types = [...el.querySelectorAll("#mv-types .pill.on")].map((b) => b.dataset.v).join(",");
  const p = new URLSearchParams({ from: f, to: t, group: g });
  if (types) p.set("types", types);
  setParams(p);
  const box = el.querySelector(".tablewrap");
  box.innerHTML = `<div class="empty">جارِ التحميل…</div>`;
  try {
    const rows = await getJSON(`/api/moves?${p}`);
    if (g === "item") rows.sort((a, b) => b.sold - a.sold || b.qty_out - a.qty_out);
    if (g === "day") rows.reverse();
    el._rows = rows;
    const keyLabel = { item: "المادة", day: "اليوم", store: "المخزن" }[g];
    const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    el.querySelector("#count").textContent = rows.length;
    for (const k of ["sold", "bought", "qty_in", "qty_out", "n"]) el.querySelector("#k-" + k).textContent = fmt(sum(k));
    box.innerHTML = rows.length ? `<table><thead><tr><th>${keyLabel}</th><th>مباع (صافي)</th><th>مشترى (صافي)</th><th>إجمالي الوارد</th><th>إجمالي الصادر</th><th>عدد الحركات</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="name">${g === "item" ? `<a href="#/item/${r.key}">${esc(r.name)}</a>` : g === "day" ? fmtDate(r.key) : esc(r.name)}</td>
        <td class="num">${fmt(r.sold)}</td><td class="num">${fmt(r.bought)}</td><td class="num qty-in">${fmt(r.qty_in)}</td><td class="num qty-out">${fmt(r.qty_out)}</td><td class="num">${r.n}</td></tr>`).join("")}
      </tbody><tfoot><tr><th>المجموع</th><th>${fmt(sum("sold"))}</th><th>${fmt(sum("bought"))}</th><th>${fmt(sum("qty_in"))}</th><th>${fmt(sum("qty_out"))}</th><th>${sum("n")}</th></tr></tfoot></table>`
      : `<div class="empty">${icon("moves", 32)}لا حركات في هذه الفترة</div>`;
  } catch (e) { box.innerHTML = `<div class="empty neg">${esc(e.message)}</div>`; }
}

function render(el) {
  const p = parseHash().params;
  const first = today().slice(0, 8) + "01";
  const sel = (p.get("types") || "").split(",");
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">الحركات</h1><p class="ph-sub">المشتريات والمبيعات والمناقلات بالكميات</p></div>
      <div class="ph-actions noprint">
        <button id="mv-export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
        <button onclick="window.print()">${icon("printer", 18)}<span>طباعة</span></button>
      </div>
    </header>
    <section class="win noprint" style="margin-bottom:var(--s-4)">
      <div class="win-head"><h2>الفترة والتجميع</h2></div>
      <div class="win-body filterbar">
        <label class="fld"><span>من</span><input type="date" id="mv-from" value="${p.get("from") || first}"></label>
        <label class="fld"><span>إلى</span><input type="date" id="mv-to" value="${p.get("to") || today()}"></label>
        <label class="fld"><span>التجميع</span><select id="mv-group">${Object.entries(GROUPS).map(([k, v]) => `<option value="${k}" ${(p.get("group") || "item") === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <div class="seg"><button class="pill" id="mv-today">اليوم</button><button class="pill" id="mv-week">آخر 7 أيام</button><button class="pill" id="mv-month">هذا الشهر</button></div>
      </div>
      <div class="win-body filterbar typebar">
        <span class="muted">الأنواع (بدون اختيار = الكل):</span>
        <div class="pills" id="mv-types">${TYPES.map(([c, n]) => `<button class="pill ${sel.includes(String(c)) ? "on" : ""}" data-v="${c}">${n}</button>`).join("")}</div>
      </div>
    </section>
    <div class="printtitle">تقرير الحركات</div>
    <div class="kpis kpis-5">
      <div class="win kpi"><span class="kpi-l">مباع (صافي)</span><span class="kpi-n fnum" id="k-sold">0</span></div>
      <div class="win kpi"><span class="kpi-l">مشترى (صافي)</span><span class="kpi-n fnum" id="k-bought">0</span></div>
      <div class="win kpi c-ok"><span class="kpi-l">إجمالي الوارد</span><span class="kpi-n fnum" id="k-qty_in">0</span></div>
      <div class="win kpi"><span class="kpi-l">إجمالي الصادر</span><span class="kpi-n fnum" id="k-qty_out">0</span></div>
      <div class="win kpi"><span class="kpi-l">عدد الحركات</span><span class="kpi-n fnum" id="k-n">0</span></div>
    </div>
    <section class="win rep">
      <div class="win-head"><h2>النتائج</h2><span class="win-count" id="count">0</span></div>
      <div class="tablewrap"></div>
    </section>`;
  const setRange = (f, t) => { el.querySelector("#mv-from").value = f; el.querySelector("#mv-to").value = t; load(el); };
  el.querySelector("#mv-today").onclick = () => setRange(today(), today());
  el.querySelector("#mv-week").onclick = () => setRange(localISO(new Date(Date.now() - 6 * 86400000)), today());
  el.querySelector("#mv-month").onclick = () => setRange(first, today());
  ["mv-from", "mv-to", "mv-group"].forEach((id) => el.querySelector("#" + id).onchange = () => load(el));
  el.querySelector("#mv-types").onclick = (e) => { const b = e.target.closest(".pill"); if (b) { b.classList.toggle("on"); load(el); } };
  el.querySelector("#mv-export").onclick = () => exportXlsx("الحركات", ["البند", "مباع", "مشترى", "وارد", "صادر", "عدد الحركات"],
    (el._rows || []).map((r) => [r.name || r.key, r.sold, r.bought, r.qty_in, r.qty_out, r.n]));
  load(el);
}

export default { render, onData: (el) => load(el), needsItems: false };
