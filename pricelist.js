// المواد والأسعار — every active item with its total quantity (all stores) and its sale price. Search, sort, Excel, print.
import { state, esc, fmt, fmtDate, today, exportXlsx, setParams } from "./core.js";
import { normalize } from "./normalize.js";
import { icon } from "./icons.js";

const params = () => new URLSearchParams(location.hash.split("?")[1] || "");
const COLS = [
  { key: "name", label: "المادة" },
  { key: "total", label: "الكمية الكلية" },
  { key: "sale_price", label: "سعر البيع" },
];

function rowsFor(p) {
  const q = normalize(p.get("q") || ""), words = q ? q.split(" ") : [];
  let rows = state.data.rows.filter((r) => r.active && !r.hidden);
  if (words.length) rows = rows.filter((r) => { const s = normalize(`${r.name} ${r.code} ${r.barcodes.join(" ")}`); return words.every((w) => s.includes(w)); });
  const sort = COLS.some((c) => c.key === p.get("sort")) ? p.get("sort") : "name";
  const dir = p.get("dir") || (sort === "name" ? "asc" : "desc");
  const m = dir === "asc" ? 1 : -1;
  rows = [...rows].sort((a, b) => {
    const x = a[sort] ?? -Infinity, y = b[sort] ?? -Infinity;
    if (x === y) return a.name.localeCompare(b.name, "ar");
    return (typeof x === "string" ? x.localeCompare(y, "ar") : x - y) * m;
  });
  return { rows, sort, dir };
}

function draw(el) {
  const { rows, sort, dir } = rowsFor(params());
  el._rows = rows;
  el.querySelector("#count").textContent = fmt(rows.length);
  el.querySelector(".tablewrap").innerHTML = rows.length ? `<table class="pricelist"><thead><tr>${COLS.map((c) =>
      `<th data-key="${c.key}" class="${c.key === sort ? "sorted " + dir : ""}" aria-sort="${c.key === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort" aria-label="ترتيب حسب ${c.label}">${c.label}</button></th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td class="name"><a href="#/item/${r.code}">${esc(r.name) || "<i class=muted>بدون اسم</i>"}</a><div class="sub">${r.code}</div></td>
      <td class="num ${r.total < 0 ? "neg" : r.total === 0 ? "zero" : ""}">${fmt(r.total)}<div class="sub">${esc(r.base_unit || "")}</div></td>
      <td class="num sale-cell">${r.sale_price ? fmt(r.sale_price) : `<span class="zero">—</span>`}</td></tr>`).join("")}</tbody></table>`
    : `<div class="empty">${icon("search", 32)}لا توجد مواد تطابق البحث</div>`;
  el.querySelectorAll(".tablewrap th[data-key]").forEach((th) => th.querySelector(".th-sort").onclick = () => {
    const pp = params(); const k = th.dataset.key;
    pp.set("dir", k === sort ? (dir === "asc" ? "desc" : "asc") : (k === "name" ? "asc" : "desc"));
    pp.set("sort", k); setParams(pp); draw(el);
    el.querySelector(`.tablewrap th[data-key="${k}"] .th-sort`)?.focus();
  });
}

function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">المواد والأسعار</h1><p class="ph-sub">كل مادة مع كميتها في كل المخازن وسعر بيع القطعة</p></div>
      <div class="ph-actions noprint">
        <button id="export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
        <button id="print">${icon("printer", 18)}<span>طباعة</span></button>
      </div>
    </header>
    <div class="printtitle">المواد والأسعار — ${fmtDate(today())}</div>
    <section class="win rep">
      <div class="win-head"><h2>المواد</h2><span class="win-count" id="count">0</span></div>
      <div class="rep-search noprint"><span class="rs-ic">${icon("search", 20)}</span>
        <input class="search" id="q" type="search" aria-label="بحث في المواد بالاسم أو الباركود أو الرقم" placeholder="ابحث باسم المادة أو الباركود أو الرقم…" autocomplete="off"></div>
      <div class="tablewrap"></div>
    </section>`;
  const q = el.querySelector("#q");
  q.value = params().get("q") || "";
  let t;
  q.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => { const pp = params(); if (q.value.trim()) pp.set("q", q.value); else pp.delete("q"); setParams(pp); draw(el); }, 120);
  });
  el.querySelector("#export").onclick = () => exportXlsx("المواد والأسعار", ["رقم", "المادة", "الكمية الكلية", "الوحدة", "سعر البيع"],
    el._rows.map((r) => [r.code, r.name, r.total, r.base_unit || "", r.sale_price ?? ""]));
  el.querySelector("#print").onclick = () => window.print();
  draw(el);
}

export default { render, onData: (el) => draw(el), onParams: (el) => { if (el.querySelector("#q")) draw(el); } };
