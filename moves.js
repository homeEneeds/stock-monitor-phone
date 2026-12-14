import { state, getJSON, fmt, esc, fmtDate, exportXlsx, today, localISO, parseHash, setParams } from "./core.js";
import { icon } from "./icons.js";

const TYPES = [[2, "بيع"], [1, "مرتجع بيع"], [21, "شراء"], [22, "مرتجع شراء"], [4, "نقل مخزني"], [25, "تلف"], [24, "تصحيح"]];
const GROUPS = { item: "حسب المادة", day: "حسب اليوم", store: "حسب المخزن" };

// ---------- one item: every move it had in the period (sales, purchases, transfers, returns…) ----------
const itemOf = (code) => state.data?.rows.find((r) => r.code === code);
function pickedItem(el) {
  const v = el.querySelector("#mv-item").value.trim();
  if (!v) return null;
  const code = Number((v.match(/#\s*(\d+)\s*$/) || [])[1] ?? (/^\d+$/.test(v) ? v : NaN));
  return itemOf(code) || state.data?.rows.find((r) => r.name === v) || null;
}
async function loadItem(el, r, f, t, types) {
  const box = el.querySelector(".tablewrap");
  box.innerHTML = `<div class="empty">جارِ التحميل…</div>`;
  const q = new URLSearchParams({ from: f, to: t }); if (types) q.set("types", types);
  try {
    const rows = (await getJSON(`/api/items/${r.code}/moves?${q}`)).reverse();   // newest first
    el._rows = null; el._moves = rows;
    const net = (code, k) => rows.filter((m) => m.b_code === code).reduce((a, m) => a + m[k], 0);
    el.querySelector("#k-sold").textContent = fmt(net(2, "qty_out") - net(1, "qty_in"));
    el.querySelector("#k-bought").textContent = fmt(net(21, "qty_in") - net(22, "qty_out"));
    el.querySelector("#k-qty_in").textContent = fmt(rows.reduce((a, m) => a + m.qty_in, 0));
    el.querySelector("#k-qty_out").textContent = fmt(rows.reduce((a, m) => a + m.qty_out, 0));
    el.querySelector("#k-n").textContent = fmt(rows.length);
    el.querySelector("#count").textContent = rows.length;
    el.querySelector("#res-title").textContent = `حركات «${r.name}»`;
    const sp = rows.filter((m) => m.sale_price != null && m.qty_out), bp = rows.find((m) => m.buy_price != null && m.qty_in);
    const avgSale = sp.length ? sp.reduce((a, m) => a + m.sale_price * m.qty_out, 0) / sp.reduce((a, m) => a + m.qty_out, 0) : null;
    el.querySelector("#mv-prices").hidden = false;
    el.querySelector("#mv-prices").innerHTML = `<span>متوسط سعر البيع في الفترة: <b class="num">${avgSale != null ? fmt(Math.round(avgSale)) : "—"}</b></span>
      <span>آخر سعر شراء: <b class="num">${bp ? fmt(bp.buy_price) : "—"}</b>${bp ? ` <small>(${fmtDate(bp.date)})</small>` : ""}</span>
      <span>سعر البيع الحالي: <b class="num">${r.sale_price != null ? fmt(r.sale_price) : "—"}</b></span>`;
    box.innerHTML = rows.length ? `<table><thead><tr><th>التاريخ</th><th>النوع</th><th>رقم المستند</th><th>المخزن</th><th>وارد</th><th>صادر</th><th>سعر البيع</th><th>سعر الشراء</th><th>الرصيد بعدها</th></tr></thead><tbody>
      ${rows.map((m) => `<tr><td>${fmtDate(m.date)}${m.time ? `<div class="sub">${m.time}</div>` : ""}</td>
        <td><span class="mv-type t-${m.b_code}">${esc(m.type_name)}</span></td><td class="num">${m.bill ?? "—"}</td><td>${esc(m.store_name || "")}</td>
        <td class="num qty-in">${m.qty_in ? fmt(m.qty_in) : ""}</td><td class="num qty-out">${m.qty_out ? fmt(m.qty_out) : ""}</td>
        <td class="num price-sale">${m.sale_price != null ? fmt(m.sale_price) : ""}</td><td class="num price-buy">${m.buy_price != null ? fmt(m.buy_price) : ""}</td>
        <td class="num ${m.running < 0 ? "neg" : ""}">${fmt(m.running)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="empty">${icon("moves", 32)}لا حركات على هذه المادة في الفترة المحددة</div>`;
  } catch (e) { box.innerHTML = `<div class="empty neg">${esc(e.message)}</div>`; }
}

async function load(el) {
  const f = el.querySelector("#mv-from").value, t = el.querySelector("#mv-to").value;
  const g = el.querySelector("#mv-group").value;
  const types = [...el.querySelectorAll("#mv-types .pill.on")].map((b) => b.dataset.v).join(",");
  const p = new URLSearchParams({ from: f, to: t, group: g });
  if (types) p.set("types", types);
  const it = pickedItem(el);
  if (it) p.set("item", it.code);
  setParams(p);
  el.querySelector("#mv-clear").hidden = !it;
  el.querySelector(".fld-group").hidden = !!it;
  if (it) return loadItem(el, it, f, t, types);
  el.querySelector("#res-title").textContent = "النتائج";
  el.querySelector("#mv-prices").hidden = true;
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
      <div class="win-head"><h2>المادة والفترة</h2></div>
      <div class="win-body filterbar mv-itembar">
        <label class="fld fld-item"><span>المادة</span>
          <input id="mv-item" list="mv-items" autocomplete="off" placeholder="اكتب اسم المادة أو رقمها ثم اخترها — فارغة = كل المواد" aria-label="المادة">
          <datalist id="mv-items">${(state.data?.rows || []).filter((r) => r.has_moves).map((r) => `<option value="${esc(r.name)} #${r.code}"></option>`).join("")}</datalist></label>
        <button type="button" id="mv-clear" class="secondary" hidden>${icon("x", 16)}<span>كل المواد</span></button>
      </div>
      <div class="win-body filterbar">
        <label class="fld"><span>من</span><input type="date" id="mv-from" value="${p.get("from") || first}"></label>
        <label class="fld"><span>إلى</span><input type="date" id="mv-to" value="${p.get("to") || today()}"></label>
        <label class="fld fld-group"><span>التجميع</span><select id="mv-group">${Object.entries(GROUPS).map(([k, v]) => `<option value="${k}" ${(p.get("group") || "item") === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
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
      <div class="win-head"><h2 id="res-title">النتائج</h2><span class="win-count" id="count">0</span></div>
      <div class="mv-prices" id="mv-prices" hidden></div>
      <div class="tablewrap"></div>
    </section>`;
  const setRange = (f, t) => { el.querySelector("#mv-from").value = f; el.querySelector("#mv-to").value = t; load(el); };
  el.querySelector("#mv-today").onclick = () => setRange(today(), today());
  el.querySelector("#mv-week").onclick = () => setRange(localISO(new Date(Date.now() - 6 * 86400000)), today());
  el.querySelector("#mv-month").onclick = () => setRange(first, today());
  ["mv-from", "mv-to", "mv-group"].forEach((id) => el.querySelector("#" + id).onchange = () => load(el));
  const itemInput = el.querySelector("#mv-item");
  const pre = p.get("item") ? itemOf(Number(p.get("item"))) : null;
  if (pre) itemInput.value = `${pre.name} #${pre.code}`;
  itemInput.addEventListener("change", () => load(el));
  itemInput.addEventListener("keydown", (e) => { if (e.key === "Enter") load(el); });
  el.querySelector("#mv-clear").onclick = () => { itemInput.value = ""; load(el); itemInput.focus(); };
  el.querySelector("#mv-types").onclick = (e) => { const b = e.target.closest(".pill"); if (b) { b.classList.toggle("on"); load(el); } };
  el.querySelector("#mv-export").onclick = () => {
    const it = pickedItem(el);
    if (it) return exportXlsx(`حركات ${it.name}`.slice(0, 28), ["التاريخ", "الوقت", "النوع", "رقم المستند", "المخزن", "وارد", "صادر", "سعر البيع", "سعر الشراء", "الرصيد بعدها"],
      (el._moves || []).map((m) => [m.date, m.time, m.type_name, m.bill, m.store_name, m.qty_in, m.qty_out, m.sale_price, m.buy_price, m.running]));
    exportXlsx("الحركات", ["البند", "مباع", "مشترى", "وارد", "صادر", "عدد الحركات"],
      (el._rows || []).map((r) => [r.name || r.key, r.sold, r.bought, r.qty_in, r.qty_out, r.n]));
  };
  load(el);
}

export default { render, onData: (el) => load(el) };
