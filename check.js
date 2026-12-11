import { getJSON, fmt, esc } from "./core.js";
import { icon } from "./icons.js";

async function run(el) {
  const box = el.querySelector("#res");
  const kp = el.querySelector("#kp");
  kp.hidden = true;
  box.innerHTML = `<div class="empty">جارِ المقارنة مع سبيدو…</div>`;
  try {
    const diffs = await getJSON("/api/reconcile");
    el.querySelector("#res-count").textContent = diffs.length;
    el.querySelector("#k-n").textContent = fmt(diffs.length);
    el.querySelector("#k-sum").textContent = fmt(diffs.reduce((a, d) => a + Math.abs(d.diff), 0));
    el.querySelector("#k-time").textContent = new Date().toLocaleTimeString("en-GB");
    kp.hidden = false;
    box.innerHTML = diffs.length ? `<div class="tablewrap"><table><thead><tr>
      <th>رقم</th><th>المادة</th><th>رصيد البرنامج</th><th>رصيد سبيدو</th><th>الفرق</th></tr></thead><tbody>
      ${diffs.map((d) => `<tr><td class="num">${d.code}</td><td class="name"><a href="#/item/${d.code}">${esc(d.name)}</a></td>
        <td class="num">${fmt(d.ours)}</td><td class="num">${fmt(d.speedo)}</td><td class="num neg">${fmt(d.diff)}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty okbox">${icon("check-circle", 32)}<p class="ok-msg">كل الأرصدة مطابقة لسبيدو</p><p class="muted">آخر فحص: ${new Date().toLocaleTimeString("en-GB")}</p></div>`;
  } catch (e) { box.innerHTML = `<div class="empty neg">${esc(e.message)}</div>`; }
}

function render(el) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">فحص المطابقة مع سبيدو</h1>
        <p class="ph-sub">يقارن رصيد كل مادة في هذا البرنامج مع الرصيد الذي يعرضه سبيدو، على نفس المخازن التي يحسبها سبيدو (المخزن الرئيسي ومخزن البيت).</p></div>
      <div class="ph-actions"><button class="primary" id="go">${icon("refresh", 18).replace('class="ic"', 'class="ic ic-lime"')}<span>إعادة الفحص</span></button></div>
    </header>
    <div class="kpis" id="kp" hidden>
      <div class="win kpi"><span class="kpi-l">مواد فيها فرق</span><span class="kpi-n fnum" id="k-n">0</span></div>
      <div class="win kpi"><span class="kpi-l">مجموع الفروقات (مطلق)</span><span class="kpi-n fnum" id="k-sum">0</span></div>
      <div class="win kpi"><span class="kpi-l">وقت آخر فحص</span><span class="kpi-n fnum" id="k-time">—</span></div>
    </div>
    <section class="win rep">
      <div class="win-head"><h2>الفروقات</h2><span class="win-count" id="res-count">0</span></div>
      <div class="win-body flush"><div id="res"></div></div>
    </section>
    <p class="muted check-note">ملاحظة: سبيدو لا يحسب مخزني نواب القديم والجديد في شاشة الرصيد لأنهما معلّمان «غير مستخدم»،
      لكنهما فيهما بضاعة فعلاً، لذلك يعرضهما هذا البرنامج ويحسبهما في الإجمالي.</p>`;
  el.querySelector("#go").onclick = () => run(el);
  run(el);
}

export default { render, needsItems: false };
