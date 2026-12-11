import { state, api, getJSON, fmt, esc, chip, fmtDate, exportXlsx, toggleShortage, onShortage } from "./core.js";
import { icon } from "./icons.js";

const TYPES = [[2, "بيع"], [1, "مرتجع بيع"], [21, "شراء"], [22, "مرتجع شراء"], [4, "نقل"], [25, "تلف"], [24, "تصحيح"], [0, "رصيد أولي"]];

function chart(moves) {
  const pts = moves.filter((m) => Math.abs(m.running) < 1e6);
  if (pts.length < 2) return "";
  const W = 900, H = 160, P = 24;
  const ys = pts.map((m) => m.running);
  const min = Math.min(0, ...ys), max = Math.max(...ys, 1);
  const x = (i) => P + (i / (pts.length - 1)) * (W - 2 * P);
  const y = (v) => H - P - ((v - min) / (max - min || 1)) * (H - 2 * P);
  const d = pts.map((m, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(m.running).toFixed(1)}`).join(" ");
  const area = `${d} L${x(pts.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  return `<svg class="ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="حركة الرصيد">
    <line class="ch-zero" x1="${P}" x2="${W - P}" y1="${y(0)}" y2="${y(0)}"/>
    <path class="ch-area" d="${area}"/>
    <path class="ch-line" d="${d}"/>
    <circle class="ch-dot" cx="${x(pts.length - 1).toFixed(1)}" cy="${y(pts[pts.length - 1].running).toFixed(1)}" r="4"/>
    <text class="ch-txt" x="${P}" y="14">${fmtDate(pts[0].date)}</text>
    <text class="ch-txt" x="${W - P}" y="14" text-anchor="end">${fmtDate(pts[pts.length - 1].date)}</text>
    <text class="ch-txt" x="${W - P}" y="${y(max) - 4}" text-anchor="end">${fmt(max)}</text></svg>`;
}

async function loadMoves(el, code) {
  const qs = new URLSearchParams();
  const f = el.querySelector("#m-from").value, t = el.querySelector("#m-to").value;
  const st = el.querySelector("#m-store").value, ty = el.querySelector("#m-type").value;
  if (f) qs.set("from", f); if (t) qs.set("to", t); if (st !== "") qs.set("store", st); if (ty) qs.set("types", ty);
  const box = el.querySelector("#moves");
  try {
    const mv = await getJSON(`/api/items/${code}/moves?${qs}`);
    el._moves = mv;
    const ch = chart(mv);
    el.querySelector("#chart").innerHTML = ch || `<div class="empty">لا يكفي عدد الحركات لرسم المنحنى</div>`;
    el.querySelector("#mv-count").textContent = mv.length;
    box.innerHTML = mv.length ? `<table><thead><tr><th>التاريخ</th><th>الوقت</th><th>النوع</th><th>رقم المستند</th><th>المخزن</th>
      <th>وارد</th><th>صادر</th><th>الرصيد بعد الحركة</th></tr></thead><tbody>
      ${[...mv].reverse().map((m) => `<tr><td>${fmtDate(m.date)}</td><td>${m.time || ""}</td><td>${esc(m.type_name)}</td><td class="num">${m.bill ?? ""}</td>
        <td>${esc(m.store_name)}</td><td class="num qty-in">${m.qty_in ? fmt(m.qty_in) : ""}</td><td class="num qty-out">${m.qty_out ? fmt(m.qty_out) : ""}</td>
        <td class="num"><b>${fmt(m.running)}</b></td></tr>`).join("")}</tbody></table>`
      : `<div class="empty">${icon("moves", 32)}لا حركات بهذه الفلاتر</div>`;
  } catch (e) { box.innerHTML = `<div class="empty neg">${esc(e.message)}</div>`; }
}

const addInner = (inList) => inList
  ? `${icon("check", 18)}<span>في النواقص</span>`
  : `${icon("plus", 18).replace('class="ic"', 'class="ic ic-lime"')}<span>أضف للنواقص</span>`;

function header(el, r) {
  const stores = state.data.stores;
  const inList = state.shortage.has(r.code);
  el.querySelector("#head").innerHTML = `
    <div class="ph-text"><h1 class="ph-title">${esc(r.name)} ${chip(r.status)}</h1>
      <p class="ph-sub">رقم <span class="fnum">${r.code}</span> · ${esc(r.category || "بدون مجموعة")} ${r.barcodes.length ? "· باركود: " + esc(r.barcodes.join("، ")) : ""}</p></div>
    <div class="ph-actions noprint">
      <a class="btn" href="javascript:history.back()">${icon("back", 18)}<span>رجوع</span></a>
      <button class="addbtn wide ${inList ? "in" : ""}" data-add="${r.code}">${addInner(inList)}</button>
    </div>`;
  const k = (label, v, cls = "", sub = "") => `<div class="win kpi ${cls}"><span class="kpi-l">${label}</span><span class="kpi-n fnum ${cls === "c-negative" ? "neg" : ""}">${v}</span>${sub}</div>`;
  el.querySelector("#kpis").innerHTML =
    stores.map((s) => { const q = r.stores[s.code] || 0; return k(esc(s.name), fmt(q), q < 0 ? "c-negative" : ""); }).join("")
    + k("الإجمالي", `${r.abnormal ? icon("alert", 22) + " " : ""}${fmt(r.total)}`, r.abnormal ? "c-negative" : "", r.units_text ? `<span class="kpi-s">${esc(r.units_text)}</span>` : "")
    + k("سعر البيع", r.sale_price ? fmt(r.sale_price) : "—", "kpi-sale", `<span class="kpi-s">لكل ${esc(r.base_unit || "قطعة")}</span>`)
    + k("مباع 30 يوم", fmt(r.sold_30))
    + k("تكفي", r.days_left === null ? "—" : `${fmt(r.days_left)} <small>يوم</small>`)
    + `<div class="win kpi kpi-dates"><span class="kpi-l">آخر بيع / شراء</span><span class="kpi-d fnum">${fmtDate(r.last_sale)} / ${fmtDate(r.last_purchase)}</span></div>`;
  el.querySelector("#notes").innerHTML =
    (r.abnormal ? `<p class="card-note n-warn">${icon("alert", 18)} الرصيد غير طبيعي — ابحث في الحركات أدناه عن الكمية الكبيرة وصححها من سبيدو.</p>` : "")
    + (r.transfer_hint ? `<p class="hint card-note n-hint">${icon("moves", 16)} ${esc(r.transfer_hint)}</p>` : "");
  el.querySelector("#minq").value = r.min_qty ?? "";
}

function render(el, { arg }) {
  const code = Number(arg);
  const r = state.data.rows.find((x) => x.code === code);
  if (!r) { el.innerHTML = `<div class="empty">المادة رقم ${esc(arg)} غير موجودة</div>`; return; }
  el.innerHTML = `
    <header class="page-head keep-print" id="head"></header>
    <div class="kpis" id="kpis"></div>
    <div id="notes"></div>
    <section class="win noprint" style="margin-bottom:var(--s-4)">
      <div class="win-head"><h2>الحد الأدنى لهذه المادة</h2></div>
      <div class="win-body filterbar">
        <span class="muted">اختياري — إذا نزل الرصيد عنه تصبح «ستنفد».</span>
        <input type="number" id="minq" min="0" style="width:120px" aria-label="الحد الأدنى"> <button class="primary" id="minq-save">حفظ</button>
        <button id="minq-clear">إلغاء الحد</button> <span id="minq-msg" class="muted"></span>
      </div>
    </section>
    <section class="win" style="margin-bottom:var(--s-4)">
      <div class="win-head"><h2>حركة الرصيد</h2></div>
      <div class="win-body"><div id="chart"></div></div>
    </section>
    <section class="win rep">
      <div class="win-head"><h2>الحركات</h2><span class="win-count" id="mv-count">0</span>
        <span class="win-act noprint"><button id="m-export">${icon("sheet", 18)}<span>Excel</span></button>
          <button class="icon-btn" onclick="window.print()" aria-label="طباعة" title="طباعة">${icon("printer", 18)}</button></span></div>
      <div class="win-body filterbar noprint">
        <label class="fld"><span>من</span><input type="date" id="m-from"></label><label class="fld"><span>إلى</span><input type="date" id="m-to"></label>
        <select id="m-store" aria-label="المخزن"><option value="">كل المخازن</option>${state.data.stores.map((s) => `<option value="${s.code}">${esc(s.name)}</option>`).join("")}</select>
        <select id="m-type" aria-label="النوع"><option value="">كل الأنواع</option>${TYPES.map(([c, n]) => `<option value="${c}">${n}</option>`).join("")}</select>
      </div>
      <div class="tablewrap" id="moves"><div class="empty">جارِ التحميل…</div></div>
    </section>`;
  header(el, r);
  ["m-from", "m-to", "m-store", "m-type"].forEach((id) => el.querySelector("#" + id).onchange = () => loadMoves(el, code));
  const saveMin = async (qty) => {
    await api(`/api/min_qty/${code}`, { method: "PUT", body: { qty } });
    el.querySelector("#minq-msg").textContent = "تم الحفظ";
    window.__reloadNow();
  };
  el.querySelector("#minq-save").onclick = () => { const v = el.querySelector("#minq").value; saveMin(v === "" ? null : Number(v)); };
  el.querySelector("#minq-clear").onclick = () => { el.querySelector("#minq").value = ""; saveMin(null); };
  el.querySelector("#m-export").onclick = () => exportXlsx(`حركة ${r.name}`.slice(0, 28),
    ["التاريخ", "الوقت", "النوع", "رقم المستند", "المخزن", "وارد", "صادر", "الرصيد"],
    (el._moves || []).map((m) => [m.date, m.time, m.type_name, m.bill, m.store_name, m.qty_in, m.qty_out, m.running]));
  el.querySelector("#head").onclick = async (e) => {
    const b = e.target.closest("[data-add]"); if (!b) return;
    b.disabled = true;
    try { await toggleShortage(r, b); } finally { b.disabled = false; }
  };
  el._off?.();
  el._off = onShortage(() => {
    const b = el.querySelector("#head [data-add]");
    if (!b) return;
    const inList = state.shortage.has(code);
    b.classList.toggle("in", inList); b.disabled = false; b.innerHTML = addInner(inList);
  });
  loadMoves(el, code);
}

function onData(el, { arg }) {
  const r = state.data.rows.find((x) => x.code === Number(arg));
  if (!r) return;
  header(el, r);
  loadMoves(el, r.code);
}

export default { render, onData };
