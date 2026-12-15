import { state, api, getJSON, STATUS, STATUS_ORDER, fmt, numCell, esc, chip, fmtDate, exportXlsx, setParams, today, localISO,
  toast, itemSupplierOf, setItemSupplier, supplierName, addSupplier, onShortage,
  classOf, classPath, inClass, classOptions, mainClasses, subClasses, setItemsClass, addClass, NO_CLASS } from "./core.js";
import { normalize } from "./normalize.js";
import { icon } from "./icons.js";

// ---------- filtering (pure: rows + params -> rows) ----------
const norms = new WeakMap();
function searchText(r) {
  let s = norms.get(r);
  if (!s) { s = normalize(`${r.name} ${r.code} ${r.barcodes.join(" ")}`); norms.set(r, s); }
  return s;
}
const csv = (p, k) => (p.get(k) ? p.get(k).split(",").filter(Boolean) : []);
const num = (p, k) => (p.get(k) !== null && p.get(k) !== "" ? Number(p.get(k)) : null);

export function applyFilters(rows, p) {
  const q = normalize(p.get("q") || "");
  const words = q ? q.split(" ") : [];
  const status = csv(p, "status");
  const cats = csv(p, "cat").map(Number);
  const cls = csv(p, "cls");
  const inStores = csv(p, "in").map(Number);
  const tmin = num(p, "tmin"), tmax = num(p, "tmax");
  const dmin = num(p, "dmin"), dmax = num(p, "dmax");
  const nosale = num(p, "nosale");
  const vis = p.get("vis") || "active";
  const lsFrom = p.get("ls_from"), lsTo = p.get("ls_to"), lpFrom = p.get("lp_from"), lpTo = p.get("lp_to");
  const cutoff = nosale !== null ? localISO(new Date(Date.now() - nosale * 86400000)) : null;

  // «تحتاج طلب» (what used to be the «قريبة النفاد» report): out of stock or about to run out, and still selling
  const needs = p.get("view") === "soon";
  const withLow = p.get("low") === "1";
  return rows.filter((r) => {
    if (needs) {
      if (!r.active || r.hidden) return false;
      if (!(r.status === "out" || r.status === "soon" || (withLow && r.status === "low"))) return false;
      if (r.status === "out" && !(r.sold_30 > 0)) return false;   // out and not selling: not a buying priority
    }
    if (vis === "active" && (!r.active || r.hidden)) return false;
    if (vis === "hidden" && r.active && !r.hidden) return false;
    if (words.length) { const t = searchText(r); if (!words.every((w) => t.includes(w))) return false; }
    if (status.length && !status.includes(r.status)) return false;
    if (cats.length && !cats.includes(r.category_code)) return false;
    if (cls.length && !cls.some((v) => inClass(r.code, v))) return false;
    const bal = inStores.length ? inStores.reduce((a, s) => a + (r.stores[s] || 0), 0) : r.total;
    if (inStores.length && !inStores.some((s) => (r.stores[s] || 0) > 0)) return false;
    if (tmin !== null && bal < tmin) return false;
    if (tmax !== null && bal > tmax) return false;
    if (dmin !== null && (r.days_left === null || r.days_left < dmin)) return false;
    if (dmax !== null && (r.days_left === null || r.days_left > dmax)) return false;
    if (lsFrom && (!r.last_sale || r.last_sale < lsFrom)) return false;
    if (lsTo && (!r.last_sale || r.last_sale > lsTo)) return false;
    if (lpFrom && (!r.last_purchase || r.last_purchase < lpFrom)) return false;
    if (lpTo && (!r.last_purchase || r.last_purchase > lpTo)) return false;
    if (cutoff && r.last_sale && r.last_sale >= cutoff) return false;
    if (p.get("nomove") === "1" && r.has_moves) return false;
    if (p.get("transfer") === "1" && !r.transfer_hint) return false;
    return true;
  });
}

const STATUS_RANK = Object.fromEntries(STATUS_ORDER.map((s, i) => [s, i]));
const URGENCY = { out: 0, soon: 1, low: 2 };
function sortRows(rows, key, dir) {
  if (key === "urgency")   // most urgent first: out, then soon, then low; fewest days left; fastest selling
    return [...rows].sort((a, b) => (URGENCY[a.status] ?? 9) - (URGENCY[b.status] ?? 9) || (a.days_left ?? 0) - (b.days_left ?? 0) || b.daily_rate - a.daily_rate);
  const m = dir === "desc" ? -1 : 1;
  const val = (r) => {
    if (key === "status") return STATUS_RANK[r.status];
    if (key.startsWith("store_")) return r.stores[key.slice(6)] ?? 0;
    if (key === "supplier") return supplierName(itemSupplierOf(r.code)) || null;
    if (key === "cls") return classPath(classOf(r.code)) || null;
    return r[key];
  };
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x === y) return a.name.localeCompare(b.name, "ar");
    if (x === null || x === undefined) return 1;   // empties always last
    if (y === null || y === undefined) return -1;
    return (typeof x === "string" ? x.localeCompare(y, "ar") : x - y) * m;
  });
}

// ---------- columns ----------
// The item's fixed supplier: chosen once here, used every time the item is added to the shortage list.
function supSelect(r) {
  const cur = itemSupplierOf(r.code);
  return `<select class="supsel" data-sup="${r.code}" aria-label="مورد ${esc(r.name)}">
    <option value="">— بدون —</option>
    ${state.suppliers.map((x) => `<option value="${x.id}" ${x.id === cur ? "selected" : ""}>${esc(x.name)}</option>`).join("")}
    <option value="new">+ مورد جديد…</option></select>`;
}

function columns(stores) {
  return [
    { key: "code", label: "رقم", cell: (r) => `<td class="num">${r.code}</td>`, x: (r) => r.code },
    { key: "name", label: "المادة", cell: (r) => `<td class="name"><a href="#/item/${r.code}">${esc(r.name) || "<i class=muted>بدون اسم</i>"}</a>
        ${r.barcodes.length ? `<div class="sub">${esc(r.barcodes.slice(0, 2).join(" · "))}${r.barcodes.length > 2 ? " …" : ""}</div>` : ""}
        ${r.transfer_hint ? `<div class="hint">${icon("moves", 14)} ${esc(r.transfer_hint)}</div>` : ""}</td>`, x: (r) => r.name },
    { key: "supplier", label: "المورد", cell: (r) => `<td class="supcell">${supSelect(r)}<span class="printonly">${esc(supplierName(itemSupplierOf(r.code)))}</span></td>`,
      x: (r) => supplierName(itemSupplierOf(r.code)) },
    { key: "cls", label: "التصنيف", cell: (r) => { const c = classOf(r.code); return `<td class="clscell">${c != null ? esc(classPath(c)) : `<span class="zero">—</span>`}</td>`; },
      x: (r) => classPath(classOf(r.code)) },
    { key: "category", label: "المجموعة", cell: (r) => `<td>${esc(r.category || "—")}</td>`, x: (r) => r.category || "" },
    ...stores.map((s) => ({ key: `store_${s.code}`, label: s.name, cell: (r) => numCell(r.stores[s.code] || 0), x: (r) => r.stores[s.code] || 0 })),
    { key: "total", label: "الإجمالي", cell: (r) => `<td class="num ${r.total < 0 ? "neg" : ""}"><b>${r.abnormal ? `<span class="abn-flag" title="كمية غير طبيعية — غالباً باركود كُتب في خانة الكمية في سبيدو. صححها من سبيدو.">${icon("alert", 16)} </span>` : ""}${fmt(r.total)}</b>
        ${r.units_text && !r.abnormal ? `<div class="sub">${esc(r.units_text)}</div>` : ""}</td>`, x: (r) => r.total },
    { key: "sale_price", label: "سعر البيع", cell: (r) => `<td class="num sale-cell">${r.sale_price ? fmt(r.sale_price) : `<span class="zero">—</span>`}</td>`, x: (r) => r.sale_price ?? "" },
    { key: "sold_7", label: "مباع 7 أيام", cell: (r) => numCell(r.sold_7), x: (r) => r.sold_7 },
    { key: "sold_30", label: "مباع 30 يوم", cell: (r) => numCell(r.sold_30), x: (r) => r.sold_30 },
    { key: "daily_rate", label: "بيع يومي", cell: (r) => numCell(r.daily_rate), x: (r) => r.daily_rate },
    { key: "days_left", label: "تكفي (يوم)", cell: (r) => `<td class="num">${r.days_left === null ? `<span class="zero" title="لا مبيعات في فترة الحساب">—</span>` : fmt(r.days_left)}</td>`, x: (r) => r.days_left ?? "" },
    { key: "status", label: "الحالة", cell: (r) => `<td>${chip(r.status)}${r.min_qty !== null && r.min_qty !== undefined ? `<div class="sub">حد أدنى ${fmt(r.min_qty)}</div>` : ""}</td>`, x: (r) => STATUS[r.status].label },
    { key: "reorder_qty", label: "اطلب", cell: (r) => numCell(r.reorder_qty), x: (r) => r.reorder_qty },
    { key: "last_sale", label: "آخر بيع", cell: (r) => `<td>${fmtDate(r.last_sale)}</td>`, x: (r) => r.last_sale || "" },
    { key: "last_purchase", label: "آخر شراء", cell: (r) => `<td>${fmtDate(r.last_purchase)}</td>`, x: (r) => r.last_purchase || "" },
  ];
}

// ---------- «الأعمدة»: which columns show, saved on this device ----------
// The table starts with the columns used every day; the rest are one tick away. «المادة» and «الإجمالي» always show.
const COLS_KEY = "sm_cols_hidden";
const COLS_LOCKED = new Set(["name", "total"]);
const COLS_DEFAULT_HIDDEN = ["code", "category", "sold_7", "daily_rate", "last_purchase"];
function hiddenCols() {
  try { const v = JSON.parse(localStorage.getItem(COLS_KEY)); if (Array.isArray(v)) return new Set(v); } catch {}
  return new Set(COLS_DEFAULT_HIDDEN);
}
const visibleCols = (stores) => { const h = hiddenCols(); return columns(stores).filter((c) => COLS_LOCKED.has(c.key) || !h.has(c.key)); };
function colsMenu(stores) {
  const h = hiddenCols();
  const all = columns(stores);
  const shown = all.filter((c) => COLS_LOCKED.has(c.key) || !h.has(c.key)).length;
  return `<details class="dd cols-dd noprint"><summary aria-label="اختيار الأعمدة الظاهرة">${icon("columns", 16)}<span>الأعمدة</span><span class="cols-n">${shown}/${all.length}</span></summary>
    <div class="dd-menu" role="group" aria-label="الأعمدة الظاهرة">${all.map((c) =>
      `<label class="dd-opt"><input type="checkbox" value="${c.key}" ${COLS_LOCKED.has(c.key) || !h.has(c.key) ? "checked" : ""} ${COLS_LOCKED.has(c.key) ? "disabled" : ""}>${esc(c.label)}</label>`).join("")}
      <button type="button" class="link cols-reset">الأعمدة الأساسية</button></div></details>`;
}

// ---------- filter panel ----------
// A dropdown with ticks: several choices allowed, closed it shows what is chosen ("الكل" when nothing is).
function ddSummary(options, selected) {
  const on = options.filter((o) => selected.includes(String(o.v)));
  if (!on.length) return "الكل";
  return on.length <= 2 ? on.map((o) => o.label).join("، ") : `${on.length} محددة`;
}
function pills(name, options, selected, label) {
  return `<details class="dd" data-multi="${name}">
    <summary aria-label="${esc(label)}: ${esc(ddSummary(options, selected))}"><span class="dd-val">${esc(ddSummary(options, selected))}</span></summary>
    <div class="dd-menu" role="group" aria-label="${esc(label)}">${options.map((o) =>
      `<label class="dd-opt"><input type="checkbox" value="${o.v}" ${selected.includes(String(o.v)) ? "checked" : ""}>${o.st ? `<span class="chip c-${o.st}">${esc(o.label)}</span>` : `<span>${esc(o.label)}</span>`}</label>`).join("")}
      <button type="button" class="link dd-clear" ${selected.length ? "" : "hidden"}>إلغاء التحديد</button></div>
  </details>`;
}

function panelHtml(p) {
  const { stores, rows } = state.data;
  const cats = [...new Map(rows.filter((r) => r.category_code !== null).map((r) => [r.category_code, r.category])).entries()]
    .sort((a, b) => a[0] - b[0]);
  const v = (k) => esc(p.get(k) ?? "");
  return `
    <div class="win-head"><h2>الفلاتر</h2><span class="win-act"><button class="link" id="f-clear">مسح الكل</button>
      <button type="button" class="icon-btn ghost" id="f-close" aria-label="إغلاق الفلاتر">${icon("x", 18)}</button></span></div>
    <div class="win-body">
    <div class="f"><label>الحالة</label>${pills("status", STATUS_ORDER.map((s) => ({ v: s, label: STATUS[s].label, st: s })), csv(p, "status"), "الحالة")}</div>
    <div class="f"><label>موجودة في المخزن</label>${pills("in", stores.map((s) => ({ v: s.code, label: s.name })), csv(p, "in"), "موجودة في المخزن")}</div>
    ${clsField(p)}
    <div class="f"><label>المجموعة (سبيدو)</label>${pills("cat", cats.map(([c, n]) => ({ v: c, label: n || "بدون" })), csv(p, "cat"), "المجموعة")}</div>
    <div class="f"><label>الرصيد ${csv(p, "in").length ? "(في المخازن المحددة)" : "(الإجمالي)"}</label>
      <div class="pair"><input type="number" data-k="tmin" aria-label="الرصيد من" placeholder="من" value="${v("tmin")}"><input type="number" data-k="tmax" aria-label="الرصيد إلى" placeholder="إلى" value="${v("tmax")}"></div></div>
    <div class="f"><label>تكفي كم يوم</label>
      <div class="pair"><input type="number" data-k="dmin" aria-label="تكفي من (يوم)" placeholder="من" value="${v("dmin")}"><input type="number" data-k="dmax" aria-label="تكفي إلى (يوم)" placeholder="إلى" value="${v("dmax")}"></div></div>
    <div class="f"><label>آخر بيع</label>
      <div class="pair"><input type="date" data-k="ls_from" aria-label="آخر بيع من" value="${v("ls_from")}"><input type="date" data-k="ls_to" aria-label="آخر بيع إلى" value="${v("ls_to")}"></div></div>
    <div class="f"><label>آخر شراء</label>
      <div class="pair"><input type="date" data-k="lp_from" aria-label="آخر شراء من" value="${v("lp_from")}"><input type="date" data-k="lp_to" aria-label="آخر شراء إلى" value="${v("lp_to")}"></div></div>
    <div class="f"><label>لم تُبع منذ (يوم)</label><input type="number" data-k="nosale" aria-label="لم تُبع منذ (يوم)" min="1" placeholder="مثلاً 15" value="${v("nosale")}"></div>
    <div class="f">
      <label class="check"><input type="checkbox" data-k="transfer" ${p.get("transfer") === "1" ? "checked" : ""}> متوفرة في مخزن ونافدة في آخر</label>
      <label class="check"><input type="checkbox" data-k="nomove" ${p.get("nomove") === "1" ? "checked" : ""}> مواد بلا أي حركة</label>
    </div>
    <div class="f"><label>تظهر</label>
      <select data-k="vis">
        <option value="active" ${(p.get("vis") || "active") === "active" ? "selected" : ""}>الفعّالة فقط</option>
        <option value="hidden" ${p.get("vis") === "hidden" ? "selected" : ""}>الموقوفة والمخفية فقط</option>
        <option value="all" ${p.get("vis") === "all" ? "selected" : ""}>الكل</option>
      </select></div>
    <div class="f"><label>الفلاتر المحفوظة</label>
      <div class="pair"><select id="f-saved"><option value="">— اختر —</option></select><button id="f-del" class="icon-btn" title="حذف الفلتر المحدد" aria-label="حذف الفلتر المحدد">${icon("trash", 18)}</button></div>
      <button id="f-save" style="margin-top:6px;width:100%">${icon("check", 18)}<span>حفظ الفلتر الحالي</span></button></div>
    </div>`;
}

async function loadSaved(el) {
  const sel = el.querySelector("#f-saved");
  try {
    const list = await getJSON("/api/filters");
    sel.innerHTML = `<option value="">— اختر —</option>` + list.map((f) => `<option value="${esc(JSON.stringify(f.state))}">${esc(f.name)}</option>`).join("");
  } catch {}
}

function currentParams() { return new URLSearchParams(location.hash.split("?")[1] || ""); }

function bindPanel(el, onChange) {
  const panel = el.querySelector(".filters");
  const set = (k, val) => {
    const p = currentParams();
    if (val === "" || val === null || val === undefined) p.delete(k); else p.set(k, val);
    setParams(p);
    onChange();
  };
  // dropdowns: ticking a box filters at once; the closed dropdown shows the choice
  const applyDd = (dd) => {
    const k = dd.dataset.multi;
    const vals = [...dd.querySelectorAll("input:checked")].map((b) => b.value);
    set(k, vals.join(","));
    const opts = [...dd.querySelectorAll(".dd-opt")].map((l) => ({ v: l.querySelector("input").value, label: l.textContent.trim() }));
    const txt = ddSummary(opts, vals);
    dd.querySelector(".dd-val").textContent = txt;
    dd.querySelector(".dd-clear").hidden = !vals.length;
    dd.querySelector("summary").setAttribute("aria-label", `${dd.querySelector(".dd-menu").getAttribute("aria-label")}: ${txt}`);
    if (k === "in") panel.querySelector('[data-k="tmin"]').closest(".f").querySelector("label").textContent =
      currentParams().get("in") ? "الرصيد (في المخازن المحددة)" : "الرصيد (الإجمالي)";
  };
  panel.addEventListener("change", (e) => { const dd = e.target.closest(".dd"); if (dd && e.target.type === "checkbox") applyDd(dd); });
  panel.addEventListener("click", (e) => {
    const c = e.target.closest(".dd-clear"); if (!c) return;
    const dd = c.closest(".dd"); dd.querySelectorAll("input:checked").forEach((b) => { b.checked = false; }); applyDd(dd); dd.querySelector("summary").focus();
  });
  // one dropdown open at a time; Escape closes it
  panel.addEventListener("toggle", (e) => { if (e.target.open) panel.querySelectorAll(".dd[open]").forEach((d) => { if (d !== e.target) d.open = false; }); }, true);
  panel.addEventListener("keydown", (e) => { const dd = e.target.closest(".dd[open]"); if (e.key === "Escape" && dd) { dd.open = false; dd.querySelector("summary").focus(); } });
  let t;
  panel.addEventListener("input", (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    clearTimeout(t);
    const val = e.target.type === "checkbox" ? (e.target.checked ? "1" : "") : e.target.value;
    t = setTimeout(() => set(k, val), e.target.type === "number" ? 250 : 0);
  });
  panel.querySelector("#f-clear").onclick = () => {   // clears the filters, keeps the view (all items / needs ordering)
    const keep = new URLSearchParams(); const p = currentParams();
    for (const k of ["view", "low"]) if (p.get(k)) keep.set(k, p.get(k));
    setParams(keep); renderAll(el);
  };
  panel.querySelector("#f-saved").onchange = (e) => {
    if (!e.target.value) return;
    setParams(new URLSearchParams(JSON.parse(e.target.value)));
    renderAll(el);
  };
  panel.querySelector("#f-save").onclick = async () => {
    const name = prompt("اسم الفلتر (مثلاً: نافدة في الرئيسي)");
    if (!name) return;
    await api("/api/filters", { method: "POST", body: { name, state: Object.fromEntries(currentParams()) } });
    loadSaved(el);
  };
  panel.querySelector("#f-del").onclick = async () => {
    const sel = panel.querySelector("#f-saved");
    const name = sel.selectedOptions[0]?.textContent;
    if (!sel.value || !confirm(`حذف الفلتر «${name}»؟`)) return;
    await api(`/api/filters/${encodeURIComponent(name)}`, { method: "DELETE" });
    loadSaved(el);
  };
  loadSaved(el);
}

// ---------- choosing items to classify (PC only: the phone copy is read-only) ----------
const picked = new Set();
const canPick = () => !window.CLOUD;
const pickTh = (shown) => canPick() ? `<th class="pick noprint"><input type="checkbox" class="pick-all" aria-label="تحديد كل المواد الظاهرة" ${shown.length && shown.every((r) => picked.has(r.code)) ? "checked" : ""}></th>` : "";
const pickTd = (r) => canPick() ? `<td class="pick noprint"><input type="checkbox" data-pick="${r.code}" aria-label="تحديد ${esc(r.name)}" ${picked.has(r.code) ? "checked" : ""}></td>` : "";
function clsField(p) {
  const opts = [...mainClasses().flatMap((m) => [{ v: m.id, label: m.name }, ...subClasses(m.id).map((x) => ({ v: x.id, label: `↳ ${x.name}` }))]), { v: NO_CLASS, label: "غير مصنّفة" }];
  return `<div class="f f-cls"><label>التصنيف</label>${pills("cls", opts, csv(p, "cls"), "التصنيف")}</div>`;
}
function drawPickBar(el) {
  const bar = el.querySelector(".cls-bar"); if (!bar) return;
  bar.hidden = !picked.size;
  if (!picked.size) return;
  const sel = bar.querySelector("#cb-cls"), keep = sel.value;
  bar.querySelector(".cb-n").textContent = `حُدّدت ${fmt(picked.size)} مادة`;
  sel.innerHTML = `<option value="">— اختر التصنيف —</option>${classOptions(keep, { none: false })}<option value="none">✕ إزالة التصنيف</option>`;
  const shown = lastRows.slice(0, 2000);
  bar.querySelector("#cb-all").textContent = `تحديد كل الظاهرة (${fmt(shown.length)})`;
}
async function newClassPrompt() {
  const raw = prompt("اسم التصنيف الجديد.\nلتصنيف فرعي اكتب الرئيسي ثم / ثم الفرعي، مثل: مطبخ/قدور")?.trim();
  if (!raw) return null;
  const [mainName, subName] = raw.split("/").map((x) => x.trim());
  let main = mainClasses().find((m) => m.name === mainName);
  const mainId = main ? main.id : await addClass(mainName);
  if (!subName) return mainId;
  const sub = subClasses(mainId).find((x) => x.name === subName);
  return sub ? sub.id : await addClass(subName, mainId);
}
function bindPickBar(el) {
  const bar = el.querySelector(".cls-bar"); if (!bar) return;
  const sel = bar.querySelector("#cb-cls");
  bar.querySelector("#cb-apply").onclick = async () => {
    if (!sel.value) { toast("اختر التصنيف أولاً"); sel.focus(); return; }
    const id = sel.value === "none" ? null : Number(sel.value);
    const codes = [...picked];
    try {
      await setItemsClass(codes, id);
      toast(id == null ? `أُزيل التصنيف عن ${fmt(codes.length)} مادة` : `صُنّفت ${fmt(codes.length)} مادة في «${classPath(id)}»`);
      picked.clear(); sel.value = ""; renderTable(el); drawPickBar(el);
    } catch (err) { toast(err.message); }
  };
  bar.querySelector("#cb-new").onclick = async () => {
    try { const id = await newClassPrompt(); if (id != null) { drawPickBar(el); sel.value = String(id); } } catch (err) { toast(err.message); }
  };
  bar.querySelector("#cb-all").onclick = () => { lastRows.slice(0, 2000).forEach((r) => picked.add(r.code)); renderTable(el); };
  bar.querySelector("#cb-clear").onclick = () => { picked.clear(); renderTable(el); };
}

// ---------- table ----------
let lastRows = [];
// «الفلاتر» opens as a panel over the page, so the table keeps the full width; the button shows how many are on
const NOT_FILTERS = new Set(["view", "low", "sort", "dir", "q", "cols"]);
function filterCount(p) { let n = 0; for (const [k, v] of p) if (!NOT_FILTERS.has(k) && v !== "") n++; return n; }
function drawerOpen(el, open) {
  const d = el.querySelector("#f-drawer"), b = el.querySelector("#f-open"); if (!d || !b) return;
  d.hidden = !open; el.querySelector("#f-back").hidden = !open; b.setAttribute("aria-expanded", open);
  if (open) d.querySelector("#f-close")?.focus(); else b.focus();
}
function bindDrawer(el) {
  el.querySelector("#f-open").onclick = () => drawerOpen(el, el.querySelector("#f-drawer").hidden);
  el.querySelector("#f-back").onclick = () => drawerOpen(el, false);
  el.querySelector("#f-drawer").addEventListener("click", (e) => { if (e.target.closest("#f-close")) drawerOpen(el, false); });
  el.querySelector("#f-drawer").addEventListener("keydown", (e) => { if (e.key === "Escape") drawerOpen(el, false); });
}

function renderTable(el, { keepScroll = true } = {}) {
  const p = currentParams();
  const fn = el.querySelector("#f-n");
  if (fn) { const n = filterCount(p); fn.hidden = !n; fn.textContent = n; }
  const cols = visibleCols(state.data.stores);
  const sort = p.get("sort") || (p.get("view") === "soon" ? "urgency" : "status");
  const dir = p.get("dir") || (sort === "status" ? "asc" : "desc");
  lastRows = sortRows(applyFilters(state.data.rows, p), sort, dir);
  const wrap = el.querySelector(".tablewrap");
  const scroll = keepScroll ? wrap.scrollTop : 0;
  const shown = lastRows.slice(0, 2000);
  wrap.innerHTML = lastRows.length ? `<table><thead><tr>${pickTh(shown)}${cols.map((c) =>
      `<th data-key="${c.key}" class="${c.key === sort ? "sorted " + dir : ""}" aria-sort="${c.key === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort" aria-label="ترتيب حسب ${esc(c.label)}">${esc(c.label)}</button></th>`).join("")}</tr></thead>
    <tbody>${shown.map((r) => `<tr class="${state.changedCodes.has(r.code) ? "updated" : ""}">${pickTd(r)}${cols.map((c) => c.cell(r)).join("")}</tr>`).join("")}</tbody></table>`
    : `<div class="empty">${icon("search", 32)}لا توجد مواد تطابق الفلاتر</div>`;
  wrap.scrollTop = scroll;
  wrap.querySelectorAll("[data-pick]:checked").forEach((i) => i.closest("tr").classList.add("picked"));
  drawPickBar(el);
  const totalQty = lastRows.reduce((a, r) => a + (r.abnormal ? 0 : r.total), 0);
  el.querySelector("#count").textContent = fmt(lastRows.length);
  el.querySelector("#k-qty").textContent = fmt(totalQty);
  el.querySelector("#k-short").textContent = fmt(lastRows.filter((r) => r.status === "out" || r.status === "soon").length);
  wrap.querySelectorAll("th[data-key]").forEach((th) => th.querySelector(".th-sort").onclick = () => {
    const pp = currentParams();
    const k = th.dataset.key;
    const curDir = pp.get("dir") || (sort === "status" ? "asc" : "desc");
    pp.set("dir", pp.get("sort") === k || (k === "status" && !pp.get("sort")) ? (curDir === "asc" ? "desc" : "asc") : (k === "name" || k === "days_left" ? "asc" : "desc"));
    pp.set("sort", k);
    setParams(pp);
    renderTable(el);
    el.querySelector(`.tablewrap th[data-key="${k}"] .th-sort`)?.focus();
  });
}

function renderAll(el) {
  const p = currentParams();
  const v = p.get("view") === "soon" ? "soon" : "";
  el.querySelectorAll(".view-tabs [data-view]").forEach((b) => { const on = b.dataset.view === v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  el.querySelector(".view-low").hidden = v !== "soon";
  el.querySelector("#v-low").checked = p.get("low") === "1";
  el.querySelector(".ph-title").textContent = v ? "مواد تحتاج طلب" : "المواد والأرصدة";
  el.querySelector(".printtitle").textContent = `${v ? "مواد تحتاج طلب" : "المواد والأرصدة"} — ${fmtDate(today())}`;
  el.querySelector(".filters").innerHTML = panelHtml(p);
  el.querySelector("#q").value = p.get("q") || "";
  bindPanel(el, () => renderTable(el, { keepScroll: false }));
  renderTable(el, { keepScroll: false });
}

function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">المواد والأرصدة</h1><p class="ph-sub">كل المواد مع أرصدتها وسرعة بيعها، وما يحتاج طلباً منها — رتّب بالنقر على عنوان العمود</p></div>
      <div class="ph-actions noprint">
        <div class="seg view-tabs" role="group" aria-label="العرض">
          <button type="button" class="pill" data-view="" aria-pressed="false">كل المواد</button>
          <button type="button" class="pill" data-view="soon" aria-pressed="false">${icon("clock", 16)}<span>تحتاج طلب</span></button>
        </div>
        <label class="check view-low"><input type="checkbox" id="v-low"> مع المنخفضة</label>
        <button id="export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
        <button id="print">${icon("printer", 18)}<span>طباعة</span></button>
      </div>
    </header>
    <div class="items-layout">
      <div class="f-back noprint" id="f-back" hidden></div>
      <aside class="filters win noprint" id="f-drawer" aria-label="الفلاتر" hidden></aside>
      <section class="items-main">
        <div class="printtitle">المواد والأرصدة — ${fmtDate(today())}</div>
        <div class="kpis noprint">
          <div class="win kpi"><span class="kpi-l">مجموع الكميات</span><span class="kpi-n fnum" id="k-qty">0</span></div>
          <div class="win kpi c-soon"><span class="kpi-l">نافدة أو ستنفد</span><span class="kpi-n fnum" id="k-short">0</span></div>
        </div>
        <section class="win rep">
          <div class="win-head"><h2>المواد</h2><span class="win-count" id="count">0</span>
            <button type="button" class="f-open noprint" id="f-open" aria-expanded="false" aria-controls="f-drawer">${icon("filter", 16)}<span>الفلاتر</span><b class="f-n" id="f-n" hidden></b></button>
            <span class="cols-slot"></span></div>
          <div class="rep-search noprint"><span class="rs-ic">${icon("search", 20)}</span>
            <input class="search" id="q" type="search" aria-label="بحث في المواد بالاسم أو الباركود أو الرقم" placeholder="ابحث باسم المادة أو الباركود أو الرقم…" autocomplete="off"></div>
          ${canPick() ? `<div class="cls-bar noprint" hidden role="region" aria-label="تصنيف المواد المحددة">
            <span class="cb-n"></span>
            <label class="cb-sel">صنّفها في <select id="cb-cls"></select></label>
            <button type="button" class="primary" id="cb-apply">${icon("check", 18)}<span>تطبيق</span></button>
            <button type="button" id="cb-new">${icon("plus", 16)}<span>تصنيف جديد</span></button>
            <button type="button" class="link" id="cb-all"></button>
            <button type="button" class="link" id="cb-clear">إلغاء التحديد</button></div>` : ""}
          <div class="tablewrap"></div>
        </section>
      </section>
    </div>`;
  const q = el.querySelector("#q");
  let t;
  q.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const p = currentParams();
      if (q.value.trim()) p.set("q", q.value); else p.delete("q");
      setParams(p);
      renderTable(el, { keepScroll: false });
    }, 120);
  });
  el.querySelector("#export").onclick = () => {
    const cols = columns(state.data.stores);
    exportXlsx(currentParams().get("view") === "soon" ? "مواد تحتاج طلب" : "المواد والأرصدة", cols.map((c) => c.label), lastRows.map((r) => cols.map((c) => c.x(r))));
  };
  // the view switch: all items / items that need ordering (with or without the «منخفضة» ones)
  el.querySelector(".view-tabs").onclick = (e) => {
    const b = e.target.closest("[data-view]"); if (!b) return;
    const pp = currentParams();
    if (b.dataset.view) pp.set("view", b.dataset.view); else { pp.delete("view"); pp.delete("low"); }
    pp.delete("sort"); pp.delete("dir");
    setParams(pp); renderAll(el);
  };
  el.querySelector("#v-low").onchange = (e) => { const pp = currentParams(); if (e.target.checked) pp.set("low", "1"); else pp.delete("low"); setParams(pp); renderTable(el, { keepScroll: false }); };
  el.querySelector("#print").onclick = () => window.print();
  // «الأعمدة»
  const slot = el.querySelector(".cols-slot");
  const drawCols = (open = false) => { slot.innerHTML = colsMenu(state.data.stores); if (open) slot.querySelector("details").open = true; };
  drawCols();
  slot.addEventListener("change", (e) => {
    const hid = new Set(columns(state.data.stores).map((c) => c.key));
    slot.querySelectorAll("input:checked").forEach((i) => hid.delete(i.value));
    COLS_LOCKED.forEach((k) => hid.delete(k));
    localStorage.setItem(COLS_KEY, JSON.stringify([...hid]));
    drawCols(true); renderTable(el);
  });
  slot.addEventListener("click", (e) => {
    if (!e.target.closest(".cols-reset")) return;
    localStorage.removeItem(COLS_KEY); drawCols(true); renderTable(el);
  });
  document.addEventListener("click", (e) => { const d = slot.querySelector("details[open]"); if (d && !slot.contains(e.target)) d.open = false; });
  const wrap = el.querySelector(".tablewrap");
  wrap.addEventListener("click", (e) => { if (e.target.closest(".supsel")) e.stopPropagation(); });
  // ticking items to classify them together
  wrap.addEventListener("change", (e) => {
    const all = e.target.closest(".pick-all");
    if (all) { lastRows.slice(0, 2000).forEach((r) => (all.checked ? picked.add(r.code) : picked.delete(r.code))); renderTable(el); return; }
    const one = e.target.closest("[data-pick]"); if (!one) return;
    const code = Number(one.dataset.pick);
    if (one.checked) picked.add(code); else picked.delete(code);
    one.closest("tr").classList.toggle("picked", one.checked);
    const shown = lastRows.slice(0, 2000), head = wrap.querySelector(".pick-all");
    if (head) head.checked = shown.length > 0 && shown.every((r) => picked.has(r.code));
    drawPickBar(el);
  });
  bindPickBar(el);
  wrap.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-sup]"); if (!sel) return;
    const code = Number(sel.dataset.sup);
    let v;
    if (sel.value === "new") {
      const name = prompt("اسم المورد الجديد:")?.trim();
      if (!name) return renderTable(el);
      try { v = await addSupplier(name); } catch (err) { toast(err.message); return renderTable(el); }
    } else v = sel.value === "" ? null : Number(sel.value);
    try {
      await setItemSupplier(code, v);
      const row = state.data.rows.find((r) => r.code === code);
      toast(v == null ? `أُزيل مورد «${row?.name || code}»` : `مورد «${row?.name || code}»: ${supplierName(v)}`);
      if (sel.value === "new") renderTable(el);
    } catch (err) { toast(err.message); renderTable(el); }
  });
  // suppliers load/change elsewhere (settings, startup): redraw so every picker lists them
  let sig = state.suppliers.map((x) => x.id + x.name).join("|");
  el._off?.();
  el._off = onShortage(() => {
    const now = state.suppliers.map((x) => x.id + x.name).join("|");
    if (now !== sig && document.contains(wrap)) { sig = now; renderTable(el); }
  });
  bindDrawer(el);
  renderAll(el);
  q.focus();
}

export default {
  render,
  onData: (el) => renderTable(el),
  onClasses: (el) => {   // classes loaded or changed: refresh the column, the filter and the picker
    const f = el.querySelector(".filters .f-cls");
    if (f) f.outerHTML = clsField(currentParams());
    renderTable(el);
  },
  onParams: (el) => renderAll(el),
};
