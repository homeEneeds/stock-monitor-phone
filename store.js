// المواد — the simple main screen: search, open a store, add to the shortage list.
import { state, STATUS, fmt, esc, fmtDate, parseHash, setParams, toggleShortage, onShortage, addShortage, toast, api, orderedStores, idleDays, isStagnant, supplierName } from "./core.js";
import { normalize } from "./normalize.js";
import { icon } from "./icons.js";

const PAGE = 150;
const norms = new WeakMap();
function idx(r) {
  let n = norms.get(r);
  if (!n) { n = { name: normalize(r.name), codes: [String(r.code), ...r.barcodes.map(normalize)] }; norms.set(r, n); }
  return n;
}

// Search: every typed word must appear (any order). Best matches first.
export function search(rows, q) {
  const nq = normalize(q);
  if (!nq) return rows;
  const words = nq.split(" ");
  const out = [];
  for (const r of rows) {
    const { name, codes } = idx(r);
    let score;
    if (codes.includes(nq)) score = 0;                                   // exact barcode / item number
    else if (words.every((w) => name.includes(w) || codes.some((c) => c.includes(w)))) {
      if (name.startsWith(nq)) score = 1;
      else if (name.split(" ").some((w) => w.startsWith(words[0]))) score = 2;
      else score = 3;
    } else continue;
    out.push([score, r]);
  }
  return out.sort((a, b) => a[0] - b[0] || byName(a[1], b[1])).map((x) => x[1]);
}

// Names that start with a letter first; odd names like "." or "1" go to the end.
const lettered = (n) => /^[\p{L}]/u.test(n.trim());
const byName = (x, y) => (lettered(y.name) - lettered(x.name)) || x.name.localeCompare(y.name, "ar");

const visibleStores = () => orderedStores();

const AVAIL = {
  all: { label: "الكل", test: () => true },
  have: { label: "المتوفر", test: (q) => q > 0 },
  none: { label: "النافد", test: (q) => q <= 0 },
  soon: { label: "قارب ينفد", test: (q, r) => q > 0 && (r.status === "soon" || r.status === "low") },
  stagnant: { label: "الراكد", test: (q, r) => isStagnant(r, q) },
};
const PERIODS = [15, 30, 60, 90, 180];

function opts() {
  const p = parseHash().params;
  return { q: p.get("q") || "", store: p.get("store") ?? "", avail: p.get("avail") || "" };
}

function qtyOf(r, store) { return store === "" ? r.total : (r.stores[store] || 0); }

// «أضف» (ink + lime plus) / «في النواقص» (ok tint + check)
const addBtnInner = (inList) => inList
  ? `${icon("check", 18)}<span>في النواقص</span>`
  : `${icon("plus", 18).replace('class="ic"', 'class="ic ic-lime"')}<span>أضف</span>`;

function rowHtml(r, store, isTop) {
  const q = qtyOf(r, store);
  const st = STATUS[r.status];
  const others = visibleStores().filter((s) => String(s.code) !== store && (r.stores[s.code] || 0) !== 0)
    .map((s) => `${esc(s.name)}: <b>${fmt(r.stores[s.code])}</b>`);
  const inList = state.shortage.has(r.code);
  return `<div class="it c-${r.status} ${isTop ? "top" : ""}" data-code="${r.code}">
    <div class="main">
      <a class="nm" href="#/item/${r.code}">${esc(r.name) || "بدون اسم"}</a>
      <div class="meta">${r.barcodes[0] ? esc(r.barcodes[0]) + " · " : ""}رقم ${r.code}${r.category ? " · " + esc(r.category) : ""}${store !== "" && others.length ? " · " + others.join(" · ") : ""}
        ${store === "" && others.length > 1 ? " · " + others.join(" · ") : ""}</div>
      <div class="meta2"><span class="sale${r.sale_price ? "" : " none"}">سعر البيع: <b class="fnum">${r.sale_price ? fmt(r.sale_price) : "—"}</b></span> · آخر بيع: <b>${r.last_sale ? fmtDate(r.last_sale) : "لم يُبع"}</b> · آخر شراء: <b>${r.last_purchase ? fmtDate(r.last_purchase) : "—"}</b> · مبيع 30 يوم: <b>${fmt(r.sold_30)}</b>${q > 0 && isStagnant(r, q) ? ` · <span class="stagtag">${isFinite(idleDays(r)) ? `راكد منذ ${fmt(idleDays(r))} يوم` : "راكد — لا بيع ولا شراء مسجّل"}</span>` : ""}</div>
    </div>
    <div class="st"><span class="chip c-${r.status}">${st.label}</span>${r.days_left !== null && r.total > 0 ? `<div class="sub">تكفي ${fmt(Math.round(r.days_left))} يوم</div>` : r.sold_30 ? `<div class="sub">يُباع ${fmt(r.sold_30)} شهرياً</div>` : ""}</div>
    <div class="qty"><div class="n fnum ${q < 0 ? "neg" : q === 0 ? "zero" : ""}">${r.abnormal ? `<span class="abn" role="img" aria-label="كمية غير طبيعية" title="كمية غير طبيعية">${icon("alert", 20)}</span>` : fmt(q)}</div><div class="u">${esc(r.base_unit)}${r.units_text && !r.abnormal && q === r.total ? " · " + esc(r.units_text) : ""}</div></div>
    <button class="addbtn ${inList ? "in" : ""}" data-add="${r.code}" aria-label="${inList ? "إزالة" : "أضف"} «${esc(r.name)}» ${inList ? "من" : "إلى"} النواقص" aria-pressed="${inList}">${addBtnInner(inList)}</button>
  </div>`;
}

function compute() {
  const { q, store, avail } = opts();
  const base = state.data.rows.filter((r) => r.active && !r.hidden);
  if (q.trim()) return { list: search(base, q), store, q };    // searching ignores the availability filter
  const a = AVAIL[avail || (store === "" ? "all" : "have")];
  const list = base.filter((r) => a.test(qtyOf(r, store), r))
    .sort(avail === "stagnant" ? (x, y) => idleDays(y) - idleDays(x) || byName(x, y) : byName);
  return { list, store, q, avail: avail || (store === "" ? "all" : "have") };
}

let shown = PAGE;
function renderList(el, reset = false) {
  if (reset) shown = PAGE;
  const { list, store, q, avail } = compute();
  const storeName = store === "" ? "كل المخازن" : visibleStores().find((s) => String(s.code) === store)?.name;
  el.querySelector(".ph-title").textContent = storeName || "المخزن";
  el.querySelector("#info").textContent = q.trim()
    ? `${fmt(list.length)} نتيجة للبحث${list.length ? " — اضغط Enter لإضافة الأولى للنواقص" : ""}`
    : `${fmt(list.length)} مادة ${AVAIL[avail].label === "الكل" ? "" : "(" + AVAIL[avail].label + ") "}في ${storeName}`;
  el.querySelectorAll(".availtabs .pill").forEach((b) => {
    b.classList.toggle("on", !q.trim() && b.dataset.avail === avail);
    b.disabled = !!q.trim();
  });
  const pb = el.querySelector(".periodbar");
  pb.hidden = avail !== "stagnant" || !!q.trim();
  const days = state.data.settings.stagnant_days;
  pb.querySelectorAll("[data-days]").forEach((b) => b.classList.toggle("on", Number(b.dataset.days) === days));
  const box = el.querySelector(".itemlist");
  box.innerHTML = list.length
    ? list.slice(0, shown).map((r, i) => rowHtml(r, store, q.trim() && i === 0)).join("") +
      (list.length > shown ? `<div class="more-rows"><button id="more" class="secondary">عرض المزيد<span class="muted">${fmt(Math.min(PAGE, list.length - shown))} مادة أخرى</span></button></div>` : "")
    : `<div class="empty">${q.trim() ? "لا توجد مادة بهذا الاسم أو الباركود" : "لا توجد مواد هنا"}</div>`;
  const more = box.querySelector("#more");
  if (more) more.onclick = () => { shown += PAGE; renderList(el); };
  el._list = list;
}

function renderStores(el, reveal = false) {
  const { store } = opts();
  const rows = state.data.rows.filter((r) => r.active && !r.hidden);
  const tabs = [{ code: "", name: "كل المخازن", n: rows.filter((r) => r.total > 0).length },
    ...visibleStores().map((s) => ({ code: String(s.code), name: s.name, n: rows.filter((r) => (r.stores[s.code] || 0) > 0).length }))];
  el.querySelector(".storetabs").innerHTML = tabs.map((t) =>
    `<button class="storetab pill ${t.code === store ? "on" : ""}" data-store="${t.code}">${esc(t.name)}<small>${fmt(t.n)}</small></button>`).join("");
  if (reveal) {   // only the tab strip scrolls (horizontally, only if it overflows) — never the page
    const strip = el.querySelector(".storetabs"), on = strip.querySelector(".storetab.on");
    if (on && strip.scrollWidth > strip.clientWidth) {
      const sr = strip.getBoundingClientRect(), tr = on.getBoundingClientRect();
      if (tr.left < sr.left) strip.scrollLeft += tr.left - sr.left;
      else if (tr.right > sr.right) strip.scrollLeft += tr.right - sr.right;
    }
  }
}

function set(k, v) {
  const p = parseHash().params;
  if (v === "" || v === null) p.delete(k); else p.set(k, v);
  setParams(p);
}

function render(el) {
  const { q } = opts();
  const sName = opts().store === "" ? "كل المخازن" : visibleStores().find((s) => String(s.code) === opts().store)?.name || "المخزن";
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">${esc(sName)}</h1><p class="ph-sub" id="info"></p></div>
      <div class="ph-actions"><a class="btn secondary backlink" href="#/home">${icon("back", 18)}<span>رجوع إلى المخازن</span></a></div>
    </header>
    <div class="simple store-screen">
      <div class="bigsearch">
        <span class="icon">${icon("search", 20)}</span>
        <input id="q" type="search" aria-label="بحث عن مادة بالاسم أو الباركود" placeholder="اكتب اسم المادة أو امسح الباركود…" autocomplete="off" value="${esc(q)}">
        <button class="clear icon-btn ghost" id="clear" title="مسح" aria-label="مسح" ${q ? "" : "hidden"}>${icon("x", 18)}</button>
      </div>
      <div class="searchhint">يمكن كتابة جزء من الاسم وبأي ترتيب، مثلاً «سائل فاين» أو «فاين سائل». لا يهم أ/ا أو ة/ه.</div>
      <div class="store-toolbar">
        <div class="storetabs seg" aria-label="المخزن"></div>
        <div class="availtabs seg" aria-label="التوفر">
          ${Object.entries(AVAIL).map(([k, v]) => `<button class="pill" data-avail="${k}">${v.label}</button>`).join("")}
        </div>
      </div>
      <div class="periodbar" hidden>
        <span>المادة تُعتبر راكدة إذا لم تُبع منذ:</span>
        <div class="seg">${PERIODS.map((d) => `<button class="pill" data-days="${d}">${d} يوم</button>`).join("")}</div>
      </div>
      <div class="itemlist"></div>
    </div>`;
  const input = el.querySelector("#q");
  let t;
  input.addEventListener("input", () => {
    el.querySelector("#clear").hidden = !input.value;
    clearTimeout(t);
    t = setTimeout(() => { set("q", input.value.trim() ? input.value : ""); renderList(el, true); }, 100);
  });
  input.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      set("q", input.value.trim() ? input.value : ""); renderList(el, true);
      const first = el._list?.[0];
      if (input.value.trim() && first) {
        if (!state.shortage.has(first.code)) await addShortage(first.code);   // keeps the item's last supplier
        const sup = supplierName(state.shortage.get(first.code)?.supplier_id);
        toast(`في النواقص: «${first.name}»${sup ? " — " + sup : ""}`);
        input.select();
      }
    }
    if (e.key === "Escape") { input.value = ""; set("q", ""); renderList(el, true); }
  });
  el.querySelector("#clear").onclick = () => { input.value = ""; set("q", ""); el.querySelector("#clear").hidden = true; renderList(el, true); input.focus(); };
  el.querySelector(".storetabs").onclick = (e) => {
    const b = e.target.closest(".storetab"); if (!b) return;
    set("store", b.dataset.store); set("avail", "");
    renderStores(el, true); renderList(el, true);
  };
  el.querySelector(".availtabs").onclick = (e) => {
    const b = e.target.closest(".pill"); if (!b) return;
    set("avail", b.dataset.avail); renderList(el, true);
  };
  el.querySelector(".periodbar").onclick = async (e) => {
    const b = e.target.closest("[data-days]"); if (!b) return;
    const settings = { ...state.data.settings, stagnant_days: Number(b.dataset.days) };
    await api("/api/settings/stagnant_days", { method: "PUT", body: { days: settings.stagnant_days } });
    state.data.settings.stagnant_days = settings.stagnant_days;
    renderStores(el); renderList(el, true);
    window.__reloadNow?.();
    toast(`الراكد الآن: بلا بيع منذ ${settings.stagnant_days} يوماً أو أكثر`);
  };
  el.querySelector(".itemlist").onclick = async (e) => {
    const b = e.target.closest("[data-add]"); if (!b) return;
    const r = state.data.rows.find((x) => x.code === Number(b.dataset.add));
    b.disabled = true;
    try { await toggleShortage(r, b); } finally { b.disabled = false; }
  };
  el._off?.();
  el._off = onShortage(() => {
    el.querySelectorAll("[data-add]").forEach((b) => {
      const inList = state.shortage.has(Number(b.dataset.add));
      b.classList.toggle("in", inList); b.disabled = false;
      b.innerHTML = addBtnInner(inList);
      const name = state.data.rows.find((x) => x.code === Number(b.dataset.add))?.name || "";
      b.setAttribute("aria-label", `${inList ? "إزالة" : "أضف"} «${name}» ${inList ? "من" : "إلى"} النواقص`);
      b.setAttribute("aria-pressed", inList);
    });
  });
  renderStores(el, true);
  renderList(el, true);
  input.focus();
}

export default {
  render,
  onData: (el) => { renderStores(el); renderList(el); },
  onParams: (el) => render(el),
};
