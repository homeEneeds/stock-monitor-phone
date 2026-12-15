// التقارير — the index of every report, grouped like the contents page of a ledger. Each line opens one report.
import { state, fmt, esc, routeAllowed, lockKey } from "./core.js";
import { icon } from "./icons.js";

// what each report answers, in the shop's words; `n` is a live figure when one is cheap and true
const GROUPS = [
  ["المخزون", [
    { route: "overview", ic: "chart", name: "لوحة القيادة", what: "ما يحتاج قراراً اليوم: ما يُطلب، وما يُنقل بين المخازن، وما ركد",
      n: (rows) => [rows.filter((r) => r.status === "soon" || (r.status === "out" && r.sold_30 > 0)).length, "تحتاج طلباً"] },
    { route: "items", ic: "table", name: "كل المواد", what: "كل مادة برصيدها في كل مخزن وسرعة بيعها، مع الفلاتر والتصنيفات" },
    { route: "pricelist", ic: "tag", name: "المواد والأسعار", what: "قائمة أسعار البيع للطباعة أو للإرسال" },
    { route: "moves", ic: "moves", name: "الحركات", what: "ما دخل وما خرج من كل مادة، بالتاريخ والفاتورة" },
  ]],
  ["البيع والمال", [
    { route: "sales", ic: "trade", name: "المبيعات", what: "كل ما بيع في فترة تختارها: المواد والكميات والربح، حسب اليوم والفاتورة والمستخدم" },
    { route: "buys", ic: "truck", name: "المشتريات", what: "كل ما اشتريته في فترة تختارها: المواد والكميات والأسعار، حسب الفاتورة والمورد" },
    { route: "costs", ic: "coins", name: "كلف", what: "قيمة البضاعة الموجودة بسعر الكلفة، لكل مخزن" },
  ]],
  ["أدوات", [
    { route: "check", ic: "check-circle", name: "فحص البيانات", what: "أرصدة سالبة وكميات غير طبيعية ومواد بلا سعر في سبيدو" },
    { route: "users", ic: "user", name: "المستخدمون", what: "من دخل إلى رَصيد ومتى، وكم ساعة" },
  ]],
];

function render(el) {
  const rows = (state.data?.rows || []).filter((r) => r.active && !r.hidden);
  const locked = state.reportLock?.set ? state.reportLock.locked : [];
  const groups = GROUPS.map(([title, list]) => [title, list.filter((x) => routeAllowed(x.route))]).filter(([, list]) => list.length);
  el.innerHTML = `
    <header class="page-head"><div class="ph-text"><h1 class="ph-title">التقارير</h1></div></header>
    <div class="rp-index">${groups.map(([title, list]) => `
      <section class="rp-group" aria-labelledby="rg-${esc(title)}">
        <h2 class="rp-gt" id="rg-${esc(title)}">${esc(title)}</h2>
        <ol class="rp-tiles">${list.map((x) => {
          const [n, unit] = x.n && rows.length ? x.n(rows) : [];
          return `<li><a class="rp-tile" href="#/${x.route}" data-route="${x.route}" title="${esc(x.what)}">
            <span class="rp-ic" aria-hidden="true">${icon(x.ic, 30)}</span>
            <span class="rp-name">${esc(x.name)}</span>
            ${n != null ? `<span class="rp-n"><b class="fnum">${fmt(n)}</b> ${unit}</span>` : ""}
            ${locked.includes(lockKey(x.route)) ? `<span class="rp-lock" title="مقفل بكلمة سر التقارير">${icon("lock", 14)}<span class="sr">مقفل</span></span>` : ""}
          </a></li>`;
        }).join("")}</ol>
      </section>`).join("")}
    </div>`;
}

export default { render, onData: (el) => render(el) };
