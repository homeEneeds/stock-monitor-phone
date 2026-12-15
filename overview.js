// لوحة القيادة — the decisions first (what to order, move, fix, clear), then the numbers behind them.
// Everything is computed from the items the screens already have, so it works on the phone copy too.
// Filters (search, store, group) narrow every panel; each panel opens the matching list.
import { state, getJSON, STATUS, STATUS_ORDER, fmt, esc, fmtDate, setParams, inClass, classOf, classById, classOptions, mainClasses } from "./core.js";
import { normalize } from "./normalize.js";
import { icon } from "./icons.js";
import { fold, bindFolds } from "./fold.js";

const NF0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const money = (n) => NF0.format(Math.round(n || 0));
const params = () => new URLSearchParams(location.hash.split("?")[1] || "");
const URG = { out: 0, soon: 1, low: 2 };

function scope(p) {
  const store = p.get("store") ?? "", cat = p.get("cat") ?? "", cls = p.get("cls") ?? "";
  const q = normalize(p.get("q") || ""), words = q ? q.split(" ") : [];
  const qty = (r) => (store === "" ? r.total : r.stores[store] || 0);
  const rows = state.data.rows.filter((r) => r.active && !r.hidden
    && (cat === "" || String(r.category_code) === cat)
    && inClass(r.code, cls)
    && (!words.length || words.every((w) => normalize(`${r.name} ${r.code} ${r.barcodes.join(" ")}`).includes(w))));
  return { rows, qty, store, cat, cls, q: p.get("q") || "" };
}
// link to «كل المواد» with the same store / group narrowing
const itemsLink = (s, extra) => {
  const u = new URLSearchParams(extra);
  if (s.store !== "") u.set("in", s.store);
  if (s.cat !== "") u.set("cat", s.cat);
  if (s.cls) u.set("cls", s.cls);
  if (s.q) u.set("q", s.q);
  return `#/items?${u}`;
};
const bar = (v, max, cls = "") => `<span class="dbar ${cls}"><i style="width:${max ? Math.max(2, Math.round(v / max * 100)) : 0}%"></i></span>`;

function decisions(s) {
  const { rows, qty } = s;
  const order = rows.filter((r) => (r.status === "soon" || (r.status === "out" && r.sold_30 > 0)));
  const move = rows.filter((r) => r.transfer_hint);
  const stag = rows.filter((r) => r.status === "stagnant" && qty(r) > 0);
  const fix = rows.filter((r) => r.status === "negative" || r.abnormal);
  const noPrice = rows.filter((r) => qty(r) > 0 && !r.sale_price);
  const card = (cls, ic, title, n, sub, href, cta) => `<a class="win link dec ${cls}" href="${href}">
      <span class="dec-ic">${icon(ic, 22)}</span><span class="dec-n fnum">${fmt(n)}</span>
      <span class="dec-t">${title}</span><span class="dec-s">${sub}</span><span class="dec-go">${cta} ${icon("chevron", 14)}</span></a>`;
  return card("c-soon", "truck", "اطلبها الآن", order.length, `نافدة وتُباع، أو ستنفد خلال ${state.data.settings.soon_days} أيام`, itemsLink(s, { view: "soon" }), "قائمة الطلب")
    + card("c-new", "moves", "انقلها بين المخازن", move.length, "متوفرة في مخزن ونافدة في آخر", itemsLink(s, { transfer: "1" }), "عرضها")
    + card("c-stagnant", "clock", "راكدة — صرّفها", stag.length, `${fmt(stag.reduce((a, r) => a + qty(r), 0))} قطعة بلا بيع منذ ${state.data.settings.stagnant_days} يوماً`, itemsLink(s, { status: "stagnant" }), "عرضها")
    + card("c-negative", "alert", "صحّحها في سبيدو", fix.length, "رصيد سالب أو كمية غير طبيعية", "#/check", "فحص البيانات")
    + card("c-low", "tag", "بلا سعر بيع", noPrice.length, "متوفرة لكن سعرها غير مسجّل في سبيدو", "#/pricelist?sort=sale_price&dir=asc", "قائمة الأسعار");
}

// the summary every visit starts with: three numbers and the one thing to do first
function hero(s) {
  const { rows, qty } = s;
  const order = rows.filter((r) => (r.status === "soon" || (r.status === "out" && r.sold_30 > 0)));
  const out = order.filter((r) => r.status === "out");
  const fix = rows.filter((r) => r.status === "negative" || r.abnormal);
  const avail = rows.filter((r) => qty(r) > 0 && !r.abnormal);
  const value = avail.reduce((a, r) => a + qty(r) * (r.sale_price || 0), 0);
  const soldValue = rows.reduce((a, r) => a + (r.sold_30 || 0) * (r.sale_price || 0), 0);
  const k = (l, n, sub, cls = "", href = "") => `<${href ? `a href="${href}"` : "div"} class="win kpi ${cls}${href ? " link dec-k" : ""}"><span class="kpi-l">${l}</span><span class="kpi-n fnum">${n}</span><span class="kpi-s">${sub}</span></${href ? "a" : "div"}>`;
  const alert = out.length
    ? `<a class="alert-line a-bad" href="${itemsLink(s, { view: "soon" })}">${icon("alert", 20)}<span><b class="fnum">${fmt(out.length)}</b> مادة نافدة وما زالت تُباع — اطلبها اليوم</span>${icon("chevron", 16)}</a>`
    : order.length
    ? `<a class="alert-line a-warn" href="${itemsLink(s, { view: "soon" })}">${icon("clock", 20)}<span><b class="fnum">${fmt(order.length)}</b> مادة ستنفد خلال ${state.data.settings.soon_days} أيام — اطلبها قبل أن تنفد</span>${icon("chevron", 16)}</a>`
    : fix.length
    ? `<a class="alert-line a-warn" href="#/check">${icon("alert", 20)}<span><b class="fnum">${fmt(fix.length)}</b> مادة رصيدها سالب أو غير طبيعي — صحّحها في سبيدو</span>${icon("chevron", 16)}</a>`
    : `<div class="alert-line a-ok">${icon("check-circle", 20)}<span>لا شيء عاجل اليوم — المخزون بخير</span></div>`;
  return `<div class="kpis kpis-hero">${k("تحتاج طلب", fmt(order.length), `منها ${fmt(out.length)} نافدة`, order.length ? "c-soon" : "", itemsLink(s, { view: "soon" }))
    + k("قيمة البضاعة", money(value), "بسعر البيع، تقريبية")
    + k("مبيع 30 يوماً", money(soldValue), "قيمة تقريبية")}</div>${alert}`;
}

function kpis(s) {
  const { rows, qty } = s;
  const avail = rows.filter((r) => qty(r) > 0 && !r.abnormal);
  const pieces = avail.reduce((a, r) => a + qty(r), 0);
  const value = avail.reduce((a, r) => a + qty(r) * (r.sale_price || 0), 0);
  const sold = rows.reduce((a, r) => a + (r.sold_30 || 0), 0);
  const soldValue = rows.reduce((a, r) => a + (r.sold_30 || 0) * (r.sale_price || 0), 0);
  const k = (l, n, sub = "") => `<div class="win kpi"><span class="kpi-l">${l}</span><span class="kpi-n fnum">${n}</span>${sub ? `<span class="kpi-s">${sub}</span>` : ""}</div>`;
  return k("مواد متوفرة", fmt(avail.length), `من ${fmt(rows.length)} مادة`)
    + k("مجموع القطع", fmt(pieces))
    + k("قيمة البضاعة بسعر البيع", money(value), "تقريبية، من سعر بيع القطعة")
    + k("مبيع آخر 30 يوماً", fmt(sold) + " قطعة", `بقيمة تقريبية ${money(soldValue)}`);
}

function statusPanel(s) {
  const c = Object.fromEntries(STATUS_ORDER.map((st) => [st, 0]));
  for (const r of s.rows) c[r.status]++;
  const total = s.rows.length || 1;
  return `<div class="stackbar" role="img" aria-label="توزيع المواد حسب الحالة">${STATUS_ORDER.filter((st) => c[st]).map((st) =>
      `<i class="c-${st}" style="flex:${c[st]}" title="${STATUS[st].label}: ${c[st]}"></i>`).join("")}</div>
    <ul class="dlist">${STATUS_ORDER.map((st) => `<li><a href="${itemsLink(s, { status: st })}"><span class="chip c-${st}">${STATUS[st].label}</span>
      <span class="dl-n fnum">${fmt(c[st])}</span><span class="dl-p">${Math.round(c[st] / total * 100)}%</span></a></li>`).join("")}</ul>`;
}

function storesPanel(s) {
  const per = state.data.stores.map((st) => {
    const rows = s.rows.filter((r) => (r.stores[st.code] || 0) > 0 && !r.abnormal);
    return { st, n: rows.length, q: rows.reduce((a, r) => a + (r.stores[st.code] || 0), 0) };
  });
  const max = Math.max(...per.map((x) => x.q), 1);
  return `<ul class="dlist">${per.map((x) => `<li><a href="#/store?store=${x.st.code}"><span class="dl-l">${esc(x.st.name)}</span>${bar(x.q, max)}
      <span class="dl-n fnum">${fmt(x.q)}</span><span class="dl-p">${fmt(x.n)} مادة</span></a></li>`).join("")}</ul>`;
}

function categoryPanel(s) {
  const by = new Map();
  for (const r of s.rows) {
    const k = r.category || "بدون مجموعة";
    const v = by.get(k) || { name: k, code: r.category_code, sold: 0, q: 0 };
    v.sold += r.sold_30 || 0; v.q += Math.max(0, s.qty(r)); by.set(k, v);
  }
  const list = [...by.values()].sort((a, b) => b.sold - a.sold).slice(0, 8);
  const max = Math.max(...list.map((x) => x.sold), 1);
  return list.length ? `<ul class="dlist">${list.map((x) => `<li><a href="${x.code == null ? "#/items" : itemsLink({ ...s, cat: String(x.code) }, {})}"><span class="dl-l">${esc(x.name)}</span>
      ${bar(x.sold, max, "c-ok")}<span class="dl-n fnum">${fmt(x.sold)}</span><span class="dl-p">رصيد ${fmt(x.q)}</span></a></li>`).join("")}</ul>`
    : `<div class="empty small">لا توجد مواد</div>`;
}

// per main class: what sold in 30 days, the stock value, and how many items (unclassified last)
function classesPanel(s) {
  const by = new Map();
  for (const r of s.rows) {
    const id = classOf(r.code), k = id == null ? 0 : (classById(id).parent_id ?? id);
    const v = by.get(k) || { k, name: k ? classById(k).name : "غير مصنّفة", n: 0, sold: 0, value: 0 };
    v.n++; v.sold += (r.sold_30 || 0) * (r.sale_price || 0);
    if (s.qty(r) > 0 && !r.abnormal) v.value += s.qty(r) * (r.sale_price || 0);
    by.set(k, v);
  }
  const list = [...by.values()].sort((a, b) => (a.k === 0) - (b.k === 0) || b.sold - a.sold);
  const max = Math.max(...list.map((x) => x.sold), 1);
  return `<ul class="dlist">${list.map((x) => `<li><a href="${itemsLink({ ...s, cls: String(x.k) }, { sort: "sold_30", dir: "desc" })}"><span class="dl-l">${esc(x.name)}</span>
      ${bar(x.sold, max, "c-ok")}<span class="dl-n fnum">${money(x.sold)}</span><span class="dl-p">${fmt(x.n)} مادة · بضاعة ${money(x.value)}</span></a></li>`).join("")}</ul>`;
}

function topList(rows, val, sub, empty, cls = "") {
  if (!rows.length) return `<div class="empty small">${empty}</div>`;
  const max = Math.max(...rows.map(val), 1);
  return `<ol class="dlist rank">${rows.map((r) => `<li><a href="#/item/${r.code}"><span class="dl-l">${esc(r.name)}</span>${bar(val(r), max, cls)}
      <span class="dl-n fnum">${fmt(val(r))}</span><span class="dl-p">${sub(r)}</span></a></li>`).join("")}</ol>`;
}

function panels(s) {
  const { rows, qty } = s;
  const top = [...rows].filter((r) => r.sold_30 > 0).sort((a, b) => b.sold_30 - a.sold_30).slice(0, 10);
  const urgent = rows.filter((r) => r.status === "soon" || (r.status === "out" && r.sold_30 > 0))
    .sort((a, b) => (URG[a.status] ?? 9) - (URG[b.status] ?? 9) || (a.days_left ?? 0) - (b.days_left ?? 0) || b.daily_rate - a.daily_rate).slice(0, 10);
  const stag = rows.filter((r) => r.status === "stagnant" && qty(r) > 0).sort((a, b) => qty(b) - qty(a)).slice(0, 10);
  const win = (cls, ic, title, body, href, more) => `<section class="win dpanel ${cls}"><div class="win-head">${icon(ic, 16)}<h2>${title}</h2>
      ${href ? `<a class="win-act" href="${href}">${more} ${icon("chevron", 14)}</a>` : ""}</div><div class="win-body">${body}</div></section>`;
  return (mainClasses().length ? win("wide", "layers", "التصنيفات — مبيع 30 يوماً (قيمة تقريبية)", classesPanel(s), "#/trade?mode=classes", "البيع والشراء") : "")
    + win("", "chart", "حالة المواد", statusPanel(s), itemsLink(s, {}), "كل المواد")
    + win("", "store", "المخازن", storesPanel(s), "#/home", "المخازن")
    + win("", "layers", "المجموعات الأكثر مبيعاً (30 يوماً)", categoryPanel(s), "", "")
    + win("wide", "chart", "الأكثر مبيعاً (30 يوماً)", topList(top, (r) => r.sold_30, (r) => `سعر ${r.sale_price ? money(r.sale_price) : "—"}`, "لا مبيعات في آخر 30 يوماً", "c-ok"), itemsLink(s, { sort: "sold_30", dir: "desc" }), "الكل")
    + win("wide", "truck", "اطلبها أولاً", topList(urgent, (r) => r.reorder_qty || 0, (r) => `${STATUS[r.status].label}${r.days_left != null ? ` · تكفي ${fmt(Math.round(r.days_left))} يوم` : ""}`, "لا شيء يحتاج طلباً الآن", "c-soon"), itemsLink(s, { view: "soon" }), "قائمة الطلب")
    + win("wide", "clock", "راكدة بأكبر كمية", topList(stag, (r) => qty(r), (r) => (r.last_sale ? `آخر بيع ${fmtDate(r.last_sale)}` : "لم يُبع"), "لا مواد راكدة", "c-stagnant"), itemsLink(s, { status: "stagnant" }), "الكل");
}

function draw(el) {
  const s = scope(params());
  el.querySelector("#d-hero").innerHTML = hero(s);
  el.querySelector("#decisions").innerHTML = decisions(s);
  el.querySelector("#d-kpis").innerHTML = kpis(s);
  el.querySelector("#d-panels").innerHTML = panels(s);
  el.querySelector("#d-scope").textContent = s.rows.length === state.data.rows.filter((r) => r.active && !r.hidden).length
    ? "كل المواد" : `${fmt(s.rows.length)} مادة حسب الفلتر`;
}

// today's activity needs the shop PC (it is not in the phone copy), so it is optional
async function today(el) {
  const box = el.querySelector("#d-today");
  try {
    const d = await getJSON("/api/recent?limit=8");
    const t = d.today || {};
    box.hidden = false;
    box.querySelector(".win-body").innerHTML = `<div class="today-k"><span>مباع اليوم <b class="fnum">${fmt(t.sold || 0)}</b></span>
        <span>مشترى اليوم <b class="fnum">${fmt(t.bought || 0)}</b></span><span>فواتير اليوم <b class="fnum">${fmt(t.bills || 0)}</b></span></div>
      <ul class="dlist">${(d.moves || []).map((m) => `<li><a href="#/item/${m.item_code}"><span class="dl-l">${esc(m.item_name || "")}</span>
        <span class="dl-p">${esc(m.type_name || "")} · ${esc(m.store_name || "")}</span><span class="dl-n fnum">${fmt(m.qty ?? 0)}</span></a></li>`).join("")}</ul>`;
  } catch { box.hidden = true; }
}

function fillCls(el) {
  const cl = el.querySelector("#d-cls"); if (!cl) return;
  cl.innerHTML = classOptions(params().get("cls") ?? "", { all: "كل التصنيفات" });
  el.querySelector("#d-cls-l").hidden = !mainClasses().length;
}

function render(el) {
  const p = params();
  const cats = [...new Map(state.data.rows.filter((r) => r.category_code !== null).map((r) => [r.category_code, r.category])).entries()].sort((a, b) => a[0] - b[0]);
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">لوحة القيادة</h1><p class="ph-sub">ما يحتاج قراراً اليوم أولاً، ثم الأرقام خلفه — اضغط أي لوحة لتفتح قائمتها</p></div>
      <div class="ph-actions noprint"><button id="print">${icon("printer", 18)}<span>طباعة</span></button></div>
    </header>
    <section class="win dfilters noprint" aria-label="فلاتر لوحة القيادة">
      <div class="win-body">
        <div class="rep-search"><span class="rs-ic">${icon("search", 20)}</span>
          <input class="search" id="d-q" type="search" aria-label="بحث في المواد" placeholder="ابحث عن مادة أو مجموعة مواد…" autocomplete="off"></div>
        <label class="trade-sel">المخزن <select id="d-store"><option value="">كل المخازن</option>${state.data.stores.map((s) => `<option value="${s.code}">${esc(s.name)}</option>`).join("")}</select></label>
        <label class="trade-sel" id="d-cls-l">التصنيف <select id="d-cls"></select></label>
        <label class="trade-sel">المجموعة <select id="d-cat"><option value="">كل المجموعات</option>${cats.map(([c, n]) => `<option value="${c}">${esc(n || "بدون")}</option>`).join("")}</select></label>
        <button type="button" id="d-reset" class="secondary">${icon("x", 16)}<span>مسح الفلاتر</span></button>
        <span class="d-scope" id="d-scope"></span>
      </div>
    </section>
    <div id="d-hero"></div>
    ${fold("dash-decisions", "القرارات", `<div class="decisions" id="decisions"></div>`, { open: true, ic: "check-circle", note: "ما تفعله اليوم" })}
    ${fold("dash-kpis", "أرقام المخزون", `<div class="kpis" id="d-kpis"></div>`, { ic: "boxes", note: "المواد، القطع، القيمة، المبيع" })}
    ${fold("dash-panels", "التفاصيل", `<div class="dgrid" id="d-panels"></div>`, { ic: "chart", note: "الحالة، المخازن، المجموعات، الأكثر مبيعاً، الراكدة" })}
    <section class="win dpanel wide" id="d-today" hidden><div class="win-head">${icon("moves", 16)}<h2>نشاط اليوم</h2>
      <a class="win-act" href="#/moves">الحركات ${icon("chevron", 14)}</a></div><div class="win-body"></div></section>`;
  const q = el.querySelector("#d-q"), st = el.querySelector("#d-store"), ct = el.querySelector("#d-cat"), cl = el.querySelector("#d-cls");
  q.value = p.get("q") || ""; st.value = p.get("store") ?? ""; ct.value = p.get("cat") ?? "";
  fillCls(el);
  const set = () => {
    const pp = new URLSearchParams();
    if (q.value.trim()) pp.set("q", q.value); if (st.value !== "") pp.set("store", st.value); if (ct.value !== "") pp.set("cat", ct.value); if (cl.value !== "") pp.set("cls", cl.value);
    setParams(pp); draw(el);
  };
  let t; q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(set, 150); });
  st.onchange = set; ct.onchange = set; cl.onchange = set;
  el.querySelector("#d-reset").onclick = () => { q.value = ""; st.value = ""; ct.value = ""; cl.value = ""; set(); };
  el.querySelector("#print").onclick = () => window.print();
  bindFolds(el);
  draw(el);
  today(el);
}

export default { render, onClasses: (el) => { if (el.querySelector("#d-hero")) { fillCls(el); draw(el); } }, onData: (el) => { if (el.querySelector("#d-hero")) { draw(el); today(el); } }, onParams: (el) => { if (el.querySelector("#decisions")) draw(el); } };
