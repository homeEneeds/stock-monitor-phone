// قائمة النواقص — the list the user writes to reorder, filtered and sent per supplier (المورد).
import { state, api, fmt, esc, fmtDate, today, exportXlsx, addShortage, removeShortage, loadShortage, onShortage, toast, STATUS,
  supplierName, addSupplier, chip, inClass, classOptions, classPath, mainClasses, NO_CLASS } from "./core.js";
import { icon } from "./icons.js";

const NONE = "none";
let supFilter = "";   // "" = all suppliers, NONE = entries without a supplier, else a supplier id (as text)
let clsFilter = "";   // "" = all classes, NO_CLASS = unclassified, else a class id (a main class includes its sub-classes)

const supKey = (s) => (s.supplier_id == null ? NONE : String(s.supplier_id));
const supLabel = (id) => (id == null ? "بدون مورد" : supplierName(id) || "بدون مورد");

function allEntries() {
  const byCode = new Map(state.data.rows.map((r) => [r.code, r]));
  return [...state.shortage.values()].map((s) => ({ s, r: byCode.get(s.code) })).filter((x) => x.r);
}
// Chosen supplier only; grouped by supplier name (entries without one last), list order kept inside a group.
function entries() {
  const order = (s) => (s.supplier_id == null ? "￿" : supplierName(s.supplier_id));
  return allEntries()
    .filter(({ s }) => (!supFilter || supKey(s) === supFilter) && inClass(s.code, clsFilter))
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => order(a.s).localeCompare(order(b.s), "ar") || a.i - b.i);
}
const grouped = () => allEntries().some(({ s }) => s.supplier_id != null);
const filterTitle = () => (supFilter ? ` — ${supFilter === NONE ? "بدون مورد" : supplierName(Number(supFilter))}` : "")
  + (clsFilter ? ` — ${clsFilter === NO_CLASS ? "غير مصنّفة" : classPath(Number(clsFilter))}` : "");

function asText() {
  const lines = [];
  let cur;
  entries().forEach(({ s, r }, i) => {
    if (grouped() && !supFilter && s.supplier_id !== cur) { cur = s.supplier_id; lines.push(`\n🚚 ${supLabel(cur)}`); }
    lines.push(`${i + 1}- ${r.name}${s.qty ? " — " + fmt(s.qty) : ""}${s.note ? " (" + s.note + ")" : ""}`);
  });
  return `النواقص${filterTitle()} — ${fmtDate(today())}\n${lines.join("\n").trim()}`;
}

// Iraqi numbers: 07xx… -> 9647xx… for a wa.me link.
function waPhone(phone) {
  let d = (phone || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "964" + d.slice(1);
  return d.length >= 10 ? d : "";
}

function supBar(el) {
  const all = allEntries();
  if (supFilter && supFilter !== NONE && !state.suppliers.some((x) => String(x.id) === supFilter)) supFilter = "";
  const count = (k) => all.filter(({ s }) => supKey(s) === k).length;
  const used = state.suppliers.filter((x) => count(String(x.id)));
  const none = count(NONE);
  el.querySelector(".supbar").innerHTML =
    [["", "الكل", all.length], ...used.map((x) => [String(x.id), x.name, count(String(x.id))]),
      ...(none && used.length ? [[NONE, "بدون مورد", none]] : [])]
      .map(([v, label, n]) => `<button class="pill ${v === supFilter ? "on" : ""}" data-supf="${v}" aria-pressed="${v === supFilter}"><span class="sl">${esc(label)}</span><b class="sc">${fmt(n)}</b></button>`).join("");
  el.querySelector("#tot").textContent = fmt(all.length);
  const sup = state.suppliers.find((x) => String(x.id) === supFilter);
  const wa = el.querySelector("#wa");
  wa.hidden = !(sup && waPhone(sup.phone));
  if (!wa.hidden) wa.innerHTML = `${icon("chat", 18)}<span>إرسال إلى ${esc(sup.name)} على واتساب</span>`;
}

function supSelect(s) {
  return `<select class="supsel" data-f="supplier_id">
    <option value="">بدون مورد</option>
    ${state.suppliers.map((x) => `<option value="${x.id}" ${x.id === s.supplier_id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}
    <option value="new">+ مورد جديد…</option></select>`;
}

function draw(el) {
  supBar(el);
  const cs = el.querySelector("#s-cls");
  if (cs) { cs.innerHTML = classOptions(clsFilter, { all: "كل التصنيفات" }); cs.value = clsFilter; el.querySelector("#s-cls-l").hidden = !mainClasses().length; }
  const empty = state.shortage.size === 0;   // nothing to copy, print, export or clear
  for (const id of ["copy", "print", "xlsx", "clear"]) { const b = el.querySelector("#" + id); if (b) b.disabled = empty; }
  const list = entries();
  const showHead = grouped() && !supFilter;
  const stores = state.data.stores.filter((st) => state.data.rows.some((r) => (r.stores[st.code] || 0) !== 0));
  el.querySelector("#n").textContent = list.length;
  el.querySelector(".shortlist").innerHTML = list.length ? list.map(({ s, r }, i) => `
    ${showHead && (i === 0 || list[i - 1].s.supplier_id !== s.supplier_id) ? `<div class="suphead">${icon("truck", 18)}<span class="sh-name">${esc(supLabel(s.supplier_id))}</span><span class="win-count">${fmt(list.filter((x) => x.s.supplier_id === s.supplier_id).length)}</span></div>` : ""}
    <div class="it c-${r.status}" data-code="${r.code}">
      <span class="num-badge">${i + 1}</span>
      <div class="main">
        <a class="nm" href="#/item/${r.code}">${esc(r.name)}</a>
        <div class="meta">${chip(r.status)} الموجود الآن: ${stores.map((st) => `${esc(st.name)} <b>${fmt(r.stores[st.code] || 0)}</b>`).join(" · ")}${r.reorder_qty ? ` · المقترح <b>${fmt(r.reorder_qty)}</b>` : ""}${r.sale_price ? ` · <span class="sale">سعر البيع <b>${fmt(r.sale_price)}</b></span>` : ""}</div>
      </div>
      <div class="sflds">
        <label class="sf sf-sup"><span>المورد</span>${supSelect(s)}</label>
        <label class="sf sf-qty"><span>الكمية</span><input class="qtyin" type="number" min="0" data-f="qty" value="${s.qty ?? ""}" placeholder="—"></label>
        <label class="sf sf-note"><span>ملاحظة</span><input class="note" type="text" data-f="note" value="${esc(s.note)}" placeholder="مثلاً: كارتونة"></label>
        <button class="rm icon-btn" data-rm="${r.code}" title="إزالة من القائمة" aria-label="إزالة من القائمة">${icon("x", 18)}</button>
      </div>
    </div>`).join("")
    : `<div class="empty">${icon("list", 32)}<p>${supFilter || clsFilter ? "لا توجد مواد تطابق الفلتر في القائمة." : "القائمة فارغة — أضف مواد من شاشة المخازن."}</p></div>`;
  el.querySelector(".printlist").innerHTML = `<h2>النواقص${esc(filterTitle())} — ${fmtDate(today())}</h2>
    <table><thead><tr><th>#</th><th>المادة</th><th>الكمية</th><th>ملاحظة</th><th>المورد</th><th>الموجود الآن</th></tr></thead><tbody>
    ${list.map(({ s, r }, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${s.qty ?? ""}</td><td>${esc(s.note)}</td><td>${esc(s.supplier_id == null ? "" : supplierName(s.supplier_id))}</td><td>${fmt(r.total)}</td></tr>`).join("")}</tbody></table>`;
}

function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">قائمة النواقص</h1><p class="ph-sub"><span id="n">0</span> مادة معروضة</p></div>
    </header>
    <div class="simple short-screen">
      <div class="short-layout">
        <div class="short-main">
          <div class="itemlist shortlist"></div>
        </div>
        <aside class="win short-side">
          <div class="win-head"><h2>ملخص</h2></div>
          <div class="win-body">
            <div class="sum-total"><span class="n" id="tot">0</span><span>مادة في القائمة</span></div>
            <h3 class="side-label" id="supfl">المورد</h3>
            <div class="supbar" role="group" aria-labelledby="supfl"></div>
            <label class="trade-sel" id="s-cls-l" hidden>التصنيف <select id="s-cls"></select></label>
            <div class="short-actions">
              <button class="primary" id="sugg">${icon("plus", 18)}<span>أضف النافدة والقريبة من النفاد</span></button>
              <button id="copy">${icon("copy", 18)}<span>نسخ للواتساب</span></button>
              <button id="wa" hidden></button>
              <button id="print">${icon("printer", 18)}<span>طباعة</span></button>
              <button id="xlsx">${icon("sheet", 18)}<span>Excel</span></button>
              <button class="danger" id="clear">${icon("trash", 18)}<span>مسح القائمة</span></button>
            </div>
          </div>
        </aside>
      </div>
      <div class="printlist"></div>
    </div>`;
  el.querySelector("#sugg").onclick = async () => {
    const r = await (await api("/api/shortage/suggested", { method: "POST" })).json();
    await loadShortage();
    toast(r.added ? `أُضيفت ${r.added} مادة مع الكمية المقترحة` : "كل المواد النافدة والقريبة من النفاد موجودة في القائمة مسبقاً");
  };
  el.querySelector("#copy").onclick = async () => {
    const text = asText();
    try { await navigator.clipboard.writeText(text); }
    catch { const ta = Object.assign(document.createElement("textarea"), { value: text }); document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
    toast(`نُسخت القائمة${filterTitle()} — الصقها في واتساب`);
  };
  el.querySelector("#wa").onclick = () => {
    const sup = state.suppliers.find((x) => String(x.id) === supFilter);
    window.open(`https://wa.me/${waPhone(sup.phone)}?text=${encodeURIComponent(asText())}`, "_blank");
  };
  el.querySelector("#print").onclick = () => window.print();
  el.querySelector("#xlsx").onclick = () => exportXlsx(`النواقص${filterTitle()}`, ["#", "المادة", "الكمية", "ملاحظة", "المورد", "الموجود الآن", "سعر البيع"],
    entries().map(({ s, r }, i) => [i + 1, r.name, s.qty ?? "", s.note, s.supplier_id == null ? "" : supplierName(s.supplier_id), r.total, r.sale_price ?? ""]));
  el.querySelector("#clear").onclick = async () => {
    if (!state.shortage.size || !confirm(`مسح كل المواد (${state.shortage.size}) من قائمة النواقص؟`)) return;
    await api("/api/shortage", { method: "DELETE" });
    await loadShortage();
  };
  el.querySelector("#s-cls").onchange = (e) => { clsFilter = e.target.value; draw(el); };
  el.querySelector(".supbar").onclick = (e) => {
    const b = e.target.closest("[data-supf]"); if (!b) return;
    supFilter = b.dataset.supf; draw(el);
  };
  const list = el.querySelector(".shortlist");
  list.onclick = async (e) => { const b = e.target.closest("[data-rm]"); if (b) await removeShortage(Number(b.dataset.rm)); };
  list.addEventListener("change", async (e) => {
    const f = e.target.dataset.f; if (!f) return;
    const code = Number(e.target.closest(".it").dataset.code);
    let v;
    if (f === "supplier_id") {
      if (e.target.value === "new") {
        const name = prompt("اسم المورد الجديد:")?.trim();
        if (!name) return draw(el);
        try { v = await addSupplier(name); } catch (err) { toast(err.message); return draw(el); }
      } else v = e.target.value === "" ? null : Number(e.target.value);
    } else v = f === "qty" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value;
    await addShortage(code, { [f]: v });
  });
  el._off?.();
  el._off = onShortage(() => { if (document.contains(list)) draw(el); });
  draw(el);
}

export default { render, onData: (el) => draw(el), onClasses: (el) => { if (el.querySelector("#s-cls")) draw(el); } };
