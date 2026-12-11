// الواجهة الرئيسية — «رفوف»: one wide shelf row per store (all stores first, the stagnant row last). Same links as before.
import { state, fmt, esc, orderedStores, isStagnant } from "./core.js";
import { icon } from "./icons.js";

const ICONS = { all: "layers", 0: "store", 1: "boxes", 2: "boxes", 3: "store", stagnant: "clock" };

function stats(qtyOf) {
  const rows = state.data.rows.filter((r) => r.active && !r.hidden);
  let have = 0, qty = 0, soon = 0, stag = 0;
  for (const r of rows) {
    const q = qtyOf(r);
    if (q > 0) { have++; if (!r.abnormal) qty += q; }
    if (q > 0 && (r.status === "soon" || r.status === "low")) soon++;
    if (isStagnant(r, q)) stag++;
  }
  return { have, qty, soon, stag };
}

// proportional bar from numbers already computed above: قارب ينفد vs. the rest of the available items
function bar(s) {
  const ok = s.have - s.soon;
  if (!s.have) return "";
  return `<div class="minibar hw-bar" aria-hidden="true">${s.soon ? `<i class="c-soon" style="flex:${s.soon}"></i>` : ""}${ok ? `<i class="c-ok" style="flex:${ok}"></i>` : ""}</div>`;
}

function tile({ href, ic, name, s, cls = "" }) {
  return `<a class="shelf ${cls}" href="${href}">
    <h2 class="shelf-name">${icon(ic, 20)}<span>${esc(name)}</span></h2>
    <div class="shelf-count"><span class="n">${fmt(s.have)}</span><span class="u">مادة متوفرة</span></div>
    <div class="shelf-qty">مجموع الكميات <b>${fmt(s.qty)}</b></div>
    <div class="shelf-flags">${bar(s)}${s.soon ? `<span class="chip c-soon">قارب ينفد ${fmt(s.soon)}</span>` : ""}${s.stag ? `<span class="chip c-stagnant">راكد ${fmt(s.stag)}</span>` : ""}${!s.have ? `<span class="chip plain">فارغ</span>` : ""}</div>
    <span class="shelf-go" aria-hidden="true">${icon("chevron", 18)}</span>
  </a>`;
}

function tilesHtml() {
  const all = stats((r) => r.total);
  const days = state.data.settings.stagnant_days;
  const stagCount = state.data.rows.filter((r) => r.active && !r.hidden && isStagnant(r)).length;
  return tile({ href: "#/store", ic: ICONS.all, name: "جميع المخازن", s: all, cls: "all" }) +
    orderedStores().map((st) => tile({
      href: `#/store?store=${st.code}`, ic: ICONS[st.code] || "boxes", name: st.name,
      s: stats((r) => r.stores[st.code] || 0),
    })).join("") +
    `<a class="shelf stag" href="#/store?avail=stagnant">
      <h2 class="shelf-name">${icon(ICONS.stagnant, 20)}<span>الراكد</span></h2>
      <div class="shelf-count"><span class="n">${fmt(stagCount)}</span><span class="u">مادة</span></div>
      <div class="shelf-qty">لها رصيد ولم تُبع منذ ${fmt(days)} يوماً أو أكثر</div>
      <div class="shelf-flags"></div>
      <span class="shelf-go" aria-hidden="true">${icon("chevron", 18)}</span>
    </a>`;
}

function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">المخازن</h1><p class="ph-sub">اختر مخزناً لعرض موجوداته، أو ابحث عن مادة في كل المخازن.</p></div>
      <div class="ph-actions"></div>
    </header>
    <div class="home">
      <div class="bigsearch home-search">
        <span class="icon">${icon("search", 20)}</span>
        <input id="q" type="search" aria-label="بحث عن مادة في كل المخازن" placeholder="ابحث عن مادة في كل المخازن — بالاسم أو الباركود…" autocomplete="off">
      </div>
      <div class="home-grid shelves">${tilesHtml()}</div>
    </div>`;
  const input = el.querySelector("#q");
  input.addEventListener("input", () => {
    if (input.value.trim()) location.hash = `#/store?q=${encodeURIComponent(input.value)}`;
  });
  input.focus();
}

export default { render, onData: (el) => { el.querySelector(".home-grid").innerHTML = tilesHtml(); } };
