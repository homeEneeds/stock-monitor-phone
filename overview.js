import { state, getJSON, STATUS, STATUS_ORDER, fmt, esc } from "./core.js";
import { icon } from "./icons.js";

const CARD_SUB = {
  negative: "تحتاج تصحيح في سبيدو",
  out: "رصيدها صفر في كل المخازن",
  soon: "اطلبها الآن",
  low: "تابعها هذا الأسبوع",
  stagnant: "لا تتحرك منذ مدة",
  ok: "رصيد مطمئن",
  new: "لم يُشترَ منها بعد",
};

function counts() {
  const c = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]));
  for (const r of state.data.rows) if (r.active && !r.hidden) c[r.status]++;
  return c;
}

function cardsHtml() {
  const c = counts();
  const s = state.data.settings;
  const sub = { ...CARD_SUB, soon: `تكفي ${s.soon_days} أيام أو أقل`, low: `تكفي أقل من ${s.low_days} يوماً`, stagnant: `بلا بيع منذ ${s.stagnant_days} يوماً` };
  return STATUS_ORDER.map((st) => `
    <a class="win link kpi c-${st}" href="#/items?status=${st}">
      <span class="kpi-l">${STATUS[st].label}</span>
      <span class="kpi-n fnum">${fmt(c[st])}</span>
      <span class="kpi-s">${sub[st]}</span>
    </a>`).join("");
}

function storesHtml() {
  const { stores, rows } = state.data;
  return stores.map((s) => {
    const withStock = rows.filter((r) => r.active && (r.stores[s.code] || 0) > 0).length;
    const qty = rows.reduce((a, r) => a + (r.abnormal ? 0 : Math.max(r.stores[s.code] || 0, 0)), 0);
    return `<a class="win link kpi" href="#/items?in=${s.code}">
      <span class="kpi-l">${icon("store", 16)}${esc(s.name)}</span>
      <span class="kpi-n fnum">${fmt(withStock)}</span>
      <span class="kpi-s">مادة متوفرة — ${fmt(qty)} قطعة</span></a>`;
  }).join("");
}

async function loadRecent(el) {
  const box = el.querySelector("#recent");
  try {
    const r = await getJSON("/api/recent?limit=10");
    const t = (label, v) => `<div class="kpi mini"><span class="kpi-l">${label}</span><span class="kpi-n fnum">${fmt(v)}</span></div>`;
    el.querySelector("#today").innerHTML = t("مباع اليوم", r.today.sold) + t("فواتير بيع", r.today.bills)
      + t("مشتريات اليوم", r.today.bought) + t("مناقلات اليوم", r.today.transferred);
    box.innerHTML = r.moves.length ? r.moves.map((m) => `
      <li><span class="ltr fnum mvq ${m.qty >= 0 ? "qty-in" : "qty-out"}">${m.qty >= 0 ? "+" : ""}${fmt(m.qty)}</span>
        <span class="grow mvn"><a href="#/item/${m.item_code}">${esc(m.item_name)}</a>
          <span class="sub">${esc(m.type_name)} — ${esc(m.store_name)}</span></span>
        <span class="sub fnum mvt">${m.at.slice(11, 16)} ${m.at.slice(5, 10).split("-").reverse().join("/")}</span></li>`).join("")
      : `<li class="muted">لا حركات</li>`;
  } catch (e) {
    box.innerHTML = `<li class="neg">${esc(e.message)}</li>`;
  }
}

function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">نظرة سريعة على المخازن</h1><p class="ph-sub">عدد المواد الفعّالة في كل حالة، وحركة اليوم من سبيدو</p></div>
    </header>
    <div class="kpis kpis-wide" id="cards">${cardsHtml()}</div>
    <div class="ov-grid">
      <section class="win">
        <div class="win-head"><h2>حركة اليوم</h2></div>
        <div class="win-body">
          <div class="kpis kpis-tight" id="today"></div>
          <h3 class="side-label">آخر الحركات في سبيدو</h3>
          <ul class="list movelist" id="recent"><li class="muted">جارِ التحميل…</li></ul>
        </div>
      </section>
      <section class="win">
        <div class="win-head"><h2>المخازن</h2></div>
        <div class="win-body"><div class="kpis kpis-tight" id="stores">${storesHtml()}</div></div>
      </section>
    </div>`;
  loadRecent(el);
}

function onData(el) {
  el.querySelector("#cards").innerHTML = cardsHtml();
  el.querySelector("#stores").innerHTML = storesHtml();
  loadRecent(el);
}

export default { render, onData };
