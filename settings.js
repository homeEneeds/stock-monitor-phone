// الإعدادات — locked with a code (رمز الدخول). Holds the stock settings, the suppliers list and the code itself.
import { api, getJSON, esc, toast, loadSuppliers, loadClasses, mainClasses, subClasses, classOf, classById, state, REPORTS, loadReportLock, lockReports } from "./core.js";
import { icon, logo } from "./icons.js";

const FIELDS = [
  ["rate_days", "عدد الأيام لحساب سرعة البيع", "يحسب البيع اليومي من مبيعات آخر كم يوم"],
  ["soon_days", "«ستنفد» إذا كانت تكفي أقل من (يوم)", "المادة التي يكفي رصيدها أقل من هذا العدد من الأيام تظهر «ستنفد»"],
  ["low_days", "«منخفضة» إذا كانت تكفي أقل من (يوم)", "حد أوسع من «ستنفد»؛ يُنبّه مبكراً قبل أن تقترب المادة من النفاد"],
  ["stagnant_days", "«راكدة» إذا لم تُبع منذ (يوم)", "المادة التي لم تُسجَّل لها مبيعات خلال هذه المدة تُعتبر راكدة"],
  ["cover_days", "الكمية المقترحة للطلب تغطي (يوم)", "عدد أيام البيع التي تغطيها الكمية المقترحة عند طلب مادة"],
  ["poll_seconds", "فحص سبيدو كل (ثانية)", "أقل قيمة 2"],
  ["balance_pct", "الشراء «غير متناسب» إذا اختلف عن البيع بأكثر من (%)", "في تقرير «البيع والشراء»: فوقها «شراء زائد» وتحتها «شراء أقل من البيع»"],
];
const DEFAULTS = { rate_days: 30, soon_days: 7, low_days: 14, stagnant_days: 30, cover_days: 30, poll_seconds: 5, balance_pct: 50 };
const PIN_RE = /^[0-9]{4,8}$/;

async function render(el) {
  const { set } = await getJSON("/api/pin");
  if (set && !state.me?.admin) {   // the owner signed in with this code already
    const ok = sessionStorage.getItem("pin") &&
      (await fetch("/api/pin/check", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: sessionStorage.getItem("pin") }) })).ok;
    if (!ok) { sessionStorage.removeItem("pin"); return lockScreen(el); }
  }
  return page(el, set);
}

function lockScreen(el) {
  el.innerHTML = `<div class="lock-wrap"><section class="win lockbox" aria-labelledby="lock-title">
      <div class="win-head"><span class="lock-chip">${icon("lock", 16)}</span><h2 id="lock-title">الإعدادات محمية</h2></div>
      <div class="win-body">
        ${logo(56).replace('class="mark"', 'class="mark lock-mark"')}
        <form id="lf">
          <div class="f"><label for="pin">رمز الدخول</label>
          <input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" aria-describedby="lmsg"></div>
          <button class="primary" type="submit">${icon("unlock", 18)}<span>دخول</span></button>
        </form>
        <div id="lmsg" class="neg" role="alert"></div>
        <p class="sub lock-hint">نسيت الرمز؟ شغّل ملف <b>reset_pin.ps1</b> الموجود في مجلد البرنامج.</p>
      </div>
    </section></div>`;
  const input = el.querySelector("#pin");
  input.focus();
  el.querySelector("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const res = await fetch("/api/pin/check", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: input.value }) });
    if (!res.ok) { el.querySelector("#lmsg").textContent = "الرمز غير صحيح"; input.select(); return; }
    sessionStorage.setItem("pin", input.value);
    page(el, true);
  };
}

async function page(el, pinSet) {
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">الإعدادات</h1><p class="ph-sub">المورّدون، حدود حالات المخزون، ورمز حماية هذه الصفحة.</p></div>
      <div class="ph-actions"><button id="fold-all" class="secondary">${icon("chev-down", 18)}<span>فتح الكل</span></button>${pinSet ? `<button id="lock" class="secondary">${icon("lock", 18)}<span>قفل الإعدادات</span></button>` : ""}</div>
    </header>
    ${pinSet ? "" : `<div class="notice warn" role="status">${icon("alert", 20)}<span>الإعدادات غير محمية بعد. أنشئ رمز دخول من نافذة «رمز الدخول» في الأسفل.</span></div>`}
    <div class="settings-grid">
      <section class="win sup-win" aria-labelledby="h-sup">
        <div class="win-head"><h2 id="h-sup" class="win-toggle-h">
          <button type="button" class="win-toggle" id="sup-toggle" aria-expanded="false" aria-controls="sup-body">
            ${icon("truck", 16)}<span>المورّدون</span><span class="win-count" id="sup-count">0</span>
            <span class="tg-hint">فتح وتعديل</span><span class="tg-ic">${icon("chevron-down", 18)}</span></button></h2></div>
        <div class="win-body" id="sup-body" hidden>
          <p class="sub">المورّدون الذين تختار منهم عند إضافة مادة إلى قائمة النواقص. رقم الهاتف اختياري، ويفعّل زر إرسال القائمة للمورّد على واتساب.</p>
          <div id="sups"></div>
          <form id="addsup" class="suprow addrow">
            <div class="f"><label for="sup-new-name">اسم مورّد جديد</label><input id="sup-new-name" name="name" maxlength="80" required></div>
            <div class="f"><label for="sup-new-phone">الهاتف (اختياري)</label><input id="sup-new-phone" name="phone" maxlength="30" inputmode="tel"></div>
            <button class="primary" type="submit">${icon("plus", 18)}<span>إضافة</span></button>
          </form>
        </div>
      </section>
      <section class="win sup-win cls-win" aria-labelledby="h-cls">
        <div class="win-head"><h2 id="h-cls" class="win-toggle-h">
          <button type="button" class="win-toggle" id="cls-toggle" aria-expanded="false" aria-controls="cls-body">
            ${icon("layers", 16)}<span>التصنيفات</span><span class="win-count" id="cls-count">0</span>
            <span class="tg-hint">فتح وتعديل</span><span class="tg-ic">${icon("chevron-down", 18)}</span></button></h2></div>
        <div class="win-body" id="cls-body" hidden>
          <p class="sub">تصنيفاتك أنت للمواد: تصنيف رئيسي وتحته فرعي، ولكل مادة تصنيف واحد. تُحفظ هنا فقط ولا تُكتب في سبيدو. تُصنَّف المواد دفعة واحدة من «كل المواد»: حدّد المواد ثم اختر التصنيف.</p>
          <div id="clss"></div>
          <form id="addcls" class="suprow addrow cls-add">
            <div class="f"><label for="cls-new-name">تصنيف رئيسي جديد</label><input id="cls-new-name" name="name" maxlength="60" required placeholder="مثلاً: أدوات مطبخ"></div>
            <button class="primary" type="submit">${icon("plus", 18)}<span>إضافة</span></button>
          </form>
        </div>
      </section>
      <section class="win sup-win" aria-labelledby="h-stock">
        <div class="win-head"><h2 id="h-stock" class="win-toggle-h">
          <button type="button" class="win-toggle" id="stock-toggle" aria-expanded="false" aria-controls="stock-body">
            ${icon("settings", 16)}<span>إعدادات المخزون</span>
            <span class="tg-hint">فتح وتعديل</span><span class="tg-ic">${icon("chevron-down", 18)}</span></button></h2></div>
        <div class="win-body" id="stock-body" hidden><form id="sf"></form></div>
      </section>
      <section class="win sup-win phone-win" aria-labelledby="h-phone">
        <div class="win-head"><h2 id="h-phone" class="win-toggle-h">
          <button type="button" class="win-toggle" id="phone-toggle" aria-expanded="false" aria-controls="phone-body">
            ${icon("user", 16)}<span>المستخدمون</span><span class="win-count" id="phone-count">…</span>
            <span class="tg-hint">فتح وتعديل</span><span class="tg-ic">${icon("chevron-down", 18)}</span></button></h2></div>
        <div id="phone-body" hidden><div class="win-body" id="phone-users"><div class="sub">جارِ التحميل…</div></div></div>
      </section>
      <section class="win sup-win" aria-labelledby="h-rlock">
        <div class="win-head"><h2 id="h-rlock" class="win-toggle-h">
          <button type="button" class="win-toggle" id="rlock-toggle" aria-expanded="false" aria-controls="rlock-body">
            ${icon("lock", 16)}<span>قفل التقارير</span>
            <span class="tg-hint">فتح وتعديل</span><span class="tg-ic">${icon("chevron-down", 18)}</span></button></h2></div>
        <div class="win-body" id="rlock-body" hidden><form id="rlk"></form></div>
      </section>
      <section class="win sup-win" aria-labelledby="h-pin">
        <div class="win-head"><h2 id="h-pin" class="win-toggle-h">
          <button type="button" class="win-toggle" id="pin-toggle" aria-expanded="false" aria-controls="pin-body">
            ${icon("lock", 16)}<span>رمز الدخول</span>
            <span class="tg-hint">فتح وتعديل</span><span class="tg-ic">${icon("chevron-down", 18)}</span></button></h2></div>
        <div class="win-body" id="pin-body" hidden>
          <p class="sub">${pinSet ? "غيّر الرمز الذي يفتح هذه الصفحة." : "أنشئ رمزاً يحمي هذه الصفحة من التعديل غير المقصود."}</p>
          <form id="pf">
            ${pinSet ? `<div class="f"><label for="pin-old">الرمز الحالي</label><input id="pin-old" name="old" type="password" inputmode="numeric" maxlength="8" required></div>` : ""}
            <div class="f"><label for="pin-new">${pinSet ? "الرمز الجديد" : "الرمز"}</label><input id="pin-new" name="new" type="password" inputmode="numeric" maxlength="8" required aria-describedby="pin-new-hint"><div class="sub" id="pin-new-hint">من 4 إلى 8 أرقام.</div></div>
            <div class="f"><label for="pin-again">إعادة الرمز</label><input id="pin-again" name="again" type="password" inputmode="numeric" maxlength="8" required></div>
            <div class="form-actions"><button class="primary" type="submit">${pinSet ? "تغيير الرمز" : "إنشاء الرمز"}</button><span id="pmsg" role="status"></span></div>
          </form>
        </div>
      </section>
    </div>`;
  el.querySelector("#lock")?.addEventListener("click", () => { sessionStorage.removeItem("pin"); lockScreen(el); });
  foldToggle(el, "sup", "#sup-new-name");
  drawSuppliers(el);
  foldToggle(el, "cls", "#cls-new-name");
  foldToggle(el, "stock");
  foldToggle(el, "phone");
  foldToggle(el, "rlock");
  foldToggle(el, "pin", null, !pinSet);   // no code yet: open, so it gets made
  const all = el.querySelector("#fold-all");
  const sync = () => { const anyShut = [...el.querySelectorAll(".win-toggle")].some((b) => b.getAttribute("aria-expanded") !== "true");
    all.querySelector("span").textContent = anyShut ? "فتح الكل" : "إغلاق الكل"; };
  all.onclick = () => { const open = all.querySelector("span").textContent === "فتح الكل";
    el.querySelectorAll(".win-toggle").forEach((b) => { if ((b.getAttribute("aria-expanded") === "true") !== open) b.click(); });
    if (open) document.activeElement?.blur(); sync(); window.scrollTo(0, 0); };
  el.querySelectorAll(".win-toggle").forEach((b) => b.addEventListener("click", sync));
  sync();
  drawClasses(el);
  settingsForm(el);
  pinForm(el, pinSet);
  reportLockForm(el);
  phoneUsers(el);
}

// ---------- report lock: which reports need the report password, and the password itself ----------
async function reportLockForm(el) {
  const f = el.querySelector("#rlk");
  const { set, locked } = await loadReportLock();
  f.innerHTML = `
    <p class="sub">التقارير المؤشَّرة لا تُفتح إلا بكلمة سر التقارير. ${set ? "" : "<b>لم تُنشأ كلمة سر بعد — لن يُقفل شيء حتى تنشئها.</b>"}</p>
    <fieldset class="report-locks"><legend class="sr-only">التقارير المقفلة</legend>
      ${Object.entries(REPORTS).map(([k, label]) => `<label class="check"><input type="checkbox" name="locked" value="${k}" ${locked.includes(k) ? "checked" : ""}> ${esc(label)}</label>`).join("")}
    </fieldset>
    ${set ? `<div class="f"><label for="rl-old">كلمة السر الحالية <span class="muted">(لتغييرها أو إزالتها فقط)</span></label><input id="rl-old" name="old" type="password" maxlength="64" autocomplete="off"></div>` : ""}
    <div class="f"><label for="rl-new">${set ? "كلمة سر جديدة (اتركها فارغة لإبقاء الحالية)" : "كلمة سر التقارير"}</label>
      <input id="rl-new" name="new" type="password" maxlength="64" autocomplete="new-password" aria-describedby="rl-hint"><div class="sub" id="rl-hint">4 أحرف أو أرقام على الأقل.</div></div>
    <div class="f"><label for="rl-again">إعادة كلمة السر</label><input id="rl-again" name="again" type="password" maxlength="64" autocomplete="new-password"></div>
    <div class="form-actions"><button class="primary" type="submit">حفظ قفل التقارير</button>
      ${set ? `<button type="button" id="rl-remove" class="danger">إزالة كلمة السر</button>` : ""}<span id="rlmsg2" role="status"></span></div>`;
  const msg = f.querySelector("#rlmsg2");
  const send = async (body, done) => {
    try { await api("/api/report-lock", { method: "PUT", body }); lockReports(); toast(done); reportLockForm(el); }
    catch (err) { if (/رمز/.test(err.message)) authError(el, err); else msg.innerHTML = `<span class="neg">${esc(err.message)}</span>`; }
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const nw = f.elements.new.value;
    const lockedNow = [...f.querySelectorAll('input[name="locked"]:checked')].map((x) => x.value);
    if (nw && nw.length < 4) { msg.innerHTML = `<span class="neg">كلمة السر 4 أحرف على الأقل</span>`; return; }
    if (nw !== f.elements.again.value) { msg.innerHTML = `<span class="neg">كلمتا السر غير متطابقتين</span>`; return; }
    send({ locked: lockedNow, old: f.elements.old?.value || null, new: nw || null }, nw ? "حُفظت كلمة سر التقارير" : "حُفظت التقارير المقفلة");
  };
  f.querySelector("#rl-remove")?.addEventListener("click", () => {
    if (!confirm("إزالة كلمة سر التقارير؟ ستُفتح كل التقارير بدون كلمة سر.")) return;
    send({ locked: [...f.querySelectorAll('input[name="locked"]:checked')].map((x) => x.value), old: f.elements.old?.value || null, remove: true },
      "أُزيلت كلمة سر التقارير");
  });
}

// ---------- suppliers ----------
// Folded by default so the list doesn't push the other windows down; the choice is remembered.
async function drawSuppliers(el) {
  await loadSuppliers();
  const box = el.querySelector("#sups");
  const cnt = el.querySelector("#sup-count"); if (cnt) cnt.textContent = state.suppliers.length;
  box.innerHTML = state.suppliers.length ? `
    <div class="suprow sup-colhead" aria-hidden="true"><span>الاسم</span><span>الهاتف</span><span></span></div>` + state.suppliers.map((s) => `
    <form class="suprow" data-id="${s.id}">
      <input name="name" value="${esc(s.name)}" maxlength="80" required aria-label="اسم المورّد ${esc(s.name)}">
      <input name="phone" value="${esc(s.phone)}" maxlength="30" inputmode="tel" aria-label="هاتف ${esc(s.name)}">
      <span class="rowact">
        <button type="submit" class="secondary">حفظ</button>
        <button type="button" class="rm danger icon-btn" data-del="${s.id}" title="حذف المورّد" aria-label="حذف المورّد ${esc(s.name)}">${icon("trash", 18)}</button>
      </span>
    </form>`).join("") : `<div class="empty small">لا يوجد موردين بعد</div>`;
  box.querySelectorAll("form").forEach((f) => f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/suppliers/${f.dataset.id}`, { method: "PUT", body: { name: f.elements.name.value, phone: f.elements.phone.value } });
      toast("حُفظ المورد");
      drawSuppliers(el);
    } catch (err) { authError(el, err); }
  });
  box.onclick = async (e) => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const s = state.suppliers.find((x) => x.id === Number(b.dataset.del));
    if (!confirm(`حذف المورد «${s.name}»؟\nالمواد التي في قائمة النواقص تبقى، لكن بدون مورد.`)) return;
    try { await api(`/api/suppliers/${s.id}`, { method: "DELETE" }); toast(`حُذف «${s.name}»`); drawSuppliers(el); }
    catch (err) { authError(el, err); }
  };
  const add = el.querySelector("#addsup");
  add.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/suppliers", { method: "POST", body: { name: add.elements.name.value, phone: add.elements.phone.value } });
      add.reset();
      drawSuppliers(el);
      add.elements.name.focus();
    } catch (err) { toast(err.message); }
  };
}

// ---------- classifications (التصنيفات) ----------
// Every settings window folds; each one remembers whether it was left open.
function foldToggle(el, key, focusSel = null, open0 = false) {
  const btn = el.querySelector(`#${key}-toggle`), body = el.querySelector(`#${key}-body`);
  const set = (open) => {
    body.hidden = !open;
    btn.setAttribute("aria-expanded", open);
    btn.querySelector(".tg-hint").textContent = open ? "إغلاق" : "فتح وتعديل";
    localStorage.setItem(`${key}-open`, open ? "1" : "");
  };
  set(open0 || localStorage.getItem(`${key}-open`) === "1");
  btn.onclick = () => { set(body.hidden); if (!body.hidden && focusSel) el.querySelector(focusSel)?.focus(); };
}
async function drawClasses(el) {
  try { await loadClasses(); } catch (err) { el.querySelector("#clss").innerHTML = `<div class="empty small">${esc(err.message)}</div>`; return; }
  const counts = new Map();
  for (const r of state.data?.rows || []) {
    const id = classOf(r.code); if (id == null) continue;
    counts.set(id, (counts.get(id) || 0) + 1);
    const pid = classById(id).parent_id; if (pid != null) counts.set(pid, (counts.get(pid) || 0) + 1);
  }
  const box = el.querySelector("#clss");
  el.querySelector("#cls-count").textContent = mainClasses().length;
  const row = (c, sub) => `
    <form class="suprow cls-row${sub ? " cls-sub" : ""}" data-id="${c.id}">
      <span class="cls-name">${sub ? `<span class="cls-arrow" aria-hidden="true">↳</span>` : ""}<input name="name" value="${esc(c.name)}" maxlength="60" required aria-label="اسم التصنيف ${esc(c.name)}"></span>
      <span class="cls-n">${counts.get(c.id) || 0} مادة</span>
      <span class="rowact">
        <button type="submit" class="secondary">حفظ</button>
        <button type="button" class="rm danger icon-btn" data-del="${c.id}" title="حذف التصنيف" aria-label="حذف التصنيف ${esc(c.name)}">${icon("trash", 18)}</button>
      </span>
    </form>`;
  box.innerHTML = mainClasses().length ? mainClasses().map((m) => `<div class="cls-group">${row(m, false)}${subClasses(m.id).map((x) => row(x, true)).join("")}
      <form class="cls-addsub" data-parent="${m.id}"><input name="name" maxlength="60" required placeholder="تصنيف فرعي تحت «${esc(m.name)}»…" aria-label="تصنيف فرعي جديد تحت ${esc(m.name)}">
        <button type="submit" class="secondary">${icon("plus", 16)}<span>فرعي</span></button></form></div>`).join("")
    : `<div class="empty small">لا توجد تصنيفات بعد — أضف أول تصنيف رئيسي في الأسفل</div>`;
  box.querySelectorAll("form.cls-row").forEach((f) => f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api(`/api/classes/${f.dataset.id}`, { method: "PUT", body: { name: f.elements.name.value } }); toast("حُفظ التصنيف"); drawClasses(el); }
    catch (err) { authError(el, err); }
  });
  box.querySelectorAll("form.cls-addsub").forEach((f) => f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/classes", { method: "POST", body: { name: f.elements.name.value, parent_id: Number(f.dataset.parent) } }); await drawClasses(el);
      el.querySelector(`form.cls-addsub[data-parent="${f.dataset.parent}"] input`)?.focus(); }
    catch (err) { toast(err.message); }
  });
  box.onclick = async (e) => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const c = classById(Number(b.dataset.del)); if (!c) return;
    const subs = subClasses(c.id).length, n = counts.get(c.id) || 0;
    if (!confirm(`حذف التصنيف «${c.name}»؟${subs ? `\nيُحذف معه ${subs} تصنيف فرعي.` : ""}${n ? `\n${n} مادة تصبح غير مصنّفة.` : ""}\nلا يتغيّر شيء في سبيدو.`)) return;
    try { await api(`/api/classes/${c.id}`, { method: "DELETE" }); toast(`حُذف «${c.name}»`); drawClasses(el); }
    catch (err) { authError(el, err); }
  };
  const add = el.querySelector("#addcls");
  add.onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/classes", { method: "POST", body: { name: add.elements.name.value } }); add.reset(); await drawClasses(el); add.elements.name.focus(); }
    catch (err) { toast(err.message); }
  };
}

// ---------- phone users: who may sign in on the phone page, and which reports each one sees ----------
// Passwords are never stored (Supabase keeps only a hash), so "copy" includes one only when it was set in this visit.
const knownPw = new Map();   // username -> password set or created during this visit
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = Object.assign(document.createElement("textarea"), { value: text }); document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
}
const loginText = (url, username, pw) =>
  `رَصيد — نسخة الهاتف\nالرابط: ${url}\nاسم المستخدم: ${username}${pw ? `\nكلمة السر: ${pw}` : ""}`;

async function phoneUsers(el) {
  const box = el.querySelector("#phone-users");
  let data;
  try { data = await getJSON("/api/phone-users"); }
  catch (err) {
    if (/رمز/.test(err.message)) return authError(el, err);
    box.innerHTML = `<div class="card-note n-hint">${icon("info", 18)}<span>${esc(err.message)}</span></div>`;
    el.querySelector("#phone-count").textContent = "—";
    return;
  }
  const R = data.reports, PC_ONLY = data.pc_only || [], DEV = data.devices || {};
  const options = (u) => `<div class="pu-opts">
      <label class="pu-devices">يدخل من <select name="devices">${Object.entries(DEV).map(([k, l]) =>
        `<option value="${k}" ${(u.devices || "phone") === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label class="check"><input type="checkbox" name="filters" ${u.show_filters === false ? "" : "checked"}> إظهار الفلاتر في التقارير</label>
      <label class="pu-start">يفتح أولاً على <select name="start">${Object.entries(R).map(([k, l]) =>
        `<option value="${k}" ${u.start_report === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label></div>`;
  const ticks = (name, on) => `<fieldset class="report-locks"><legend class="sr-only">التقارير الظاهرة</legend>${Object.entries(R).map(([k, l]) =>
    `<label class="check"><input type="checkbox" name="${name}" value="${k}" ${on.includes(k) ? "checked" : ""}> ${esc(l)}${PC_ONLY.includes(k) ? ` <small class="sub">(حاسوب)</small>` : ""}</label>`).join("")}</fieldset>`;
  el.querySelector("#phone-count").textContent = data.users.length;
  box.innerHTML = `
    <form class="login-switch" id="pc-login-sw">
      <label class="check"><input type="checkbox" name="on" ${data.login?.enabled ? "checked" : ""} ${data.login?.pin_set ? "" : "disabled"}>
        <b>طلب الدخول بحساب على الحاسوب أيضاً</b></label>
      <p class="sub">${data.login?.pin_set ? "عند التفعيل يطلب البرنامج اسم المستخدم وكلمة السر على كل حاسوب. المدير يدخل باسم <b dir=\"ltr\">admin</b> وكلمة سره هي رمز الإعدادات. الحساب الذي «يدخل من الهاتف فقط» لا يدخل على الحاسوب."
        : "ضع رمز دخول للإعدادات أولاً — به يدخل المدير."}</p>
    </form>
    <p class="sub">كل مستخدم يدخل باسمه وكلمة سره، ويرى التقارير المؤشَّرة له فقط، ومن الأجهزة المختارة له. المنع في قاعدة البيانات نفسها، وليس إخفاءً للشاشة فقط.</p>
    <div class="phone-list">${data.users.map((u) => `
      <form class="phone-user" data-id="${u.id}" data-username="${esc(u.username)}">
        <div class="pu-head"><b class="pu-name" dir="ltr">${esc(u.username)}</b><span class="pu-dev">${esc(DEV[u.devices] || "")}</span>
          <span class="sub">${u.last_sign_in ? "آخر دخول " + esc(u.last_sign_in.slice(0, 10).split("-").reverse().join("/")) : "لم يدخل بعد"}</span></div>
        ${ticks("rep", u.reports)}
        ${options(u)}
        <div class="form-actions">
          <button class="primary" type="submit">حفظ</button>
          <button type="button" class="secondary" data-copy>${icon("copy", 18)}<span>نسخ بيانات الدخول</span></button>
          <button type="button" class="secondary" data-pass>تغيير كلمة السر</button>
          ${u.username.includes("@") ? "" : `<button type="button" class="danger icon-btn" data-del title="حذف المستخدم" aria-label="حذف المستخدم ${esc(u.username)}">${icon("trash", 18)}</button>`}
        </div>
      </form>`).join("") || `<div class="empty small">لا يوجد مستخدمون بعد</div>`}</div>
    <form id="pu-new" class="phone-user new">
      <div class="pu-head"><b>مستخدم جديد</b></div>
      <div class="pu-fields">
        <div class="f"><label for="pu-name">اسم المستخدم</label><input id="pu-name" name="username" dir="ltr" autocomplete="off" required maxlength="30" aria-describedby="pu-name-hint">
          <div class="sub" id="pu-name-hint">حروف إنجليزية صغيرة وأرقام، مثل ahmad أو shop2</div></div>
        <div class="f"><label for="pu-pass">كلمة السر</label><input id="pu-pass" name="password" type="password" autocomplete="new-password" required minlength="6"></div>
      </div>
      ${ticks("rep", ["home"])}
      ${options({ show_filters: true, start_report: "home" })}
      <div class="form-actions"><button class="primary" type="submit">${icon("plus", 18)}<span>إضافة المستخدم</span></button><span id="pu-msg" role="status"></span></div>
    </form>`;
  const picked = (f) => [...f.querySelectorAll('input[name="rep"]:checked')].map((x) => x.value);
  const extras = (f) => ({ show_filters: f.querySelector('input[name="filters"]').checked, start_report: f.querySelector('select[name="start"]').value,
                           devices: f.querySelector('select[name="devices"]').value });
  const sw = box.querySelector("#pc-login-sw input");
  sw.onchange = async () => {
    if (sw.checked && !confirm("سيُطلب الدخول بحساب على الحاسوب من الآن.\nالمدير: اسم المستخدم admin وكلمة السر رمز الإعدادات.\nمتابعة؟")) { sw.checked = false; return; }
    try { await api("/api/auth/required", { method: "PUT", body: { on: sw.checked } }); toast(sw.checked ? "فُعّل الدخول بحساب على الحاسوب" : "أُلغي طلب الدخول على الحاسوب");
      if (sw.checked) setTimeout(() => location.reload(), 900); }
    catch (err) { sw.checked = !sw.checked; fail(err); }
  };
  const fail = (err) => { if (/رمز/.test(err.message)) authError(el, err); else toast(err.message); };
  box.querySelectorAll("form.phone-user[data-id]").forEach((f) => {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await (await api(`/api/phone-users/${f.dataset.id}/reports`, { method: "PUT", body: { username: f.dataset.username, reports: picked(f), ...extras(f) } })).json();
        toast(r.note ? `حُفظت على الحاسوب — ${r.note}` : `حُفظت إعدادات ${f.dataset.username}`);
      }
      catch (err) { fail(err); }
    };
    const newPassword = async () => {
      const pw = prompt(`كلمة السر الجديدة لـ ${f.dataset.username} (6 أحرف على الأقل):`);
      if (!pw) return null;
      try { await api(`/api/phone-users/${f.dataset.id}/password`, { method: "PUT", body: { password: pw } }); knownPw.set(f.dataset.username, pw); return pw; }
      catch (err) { fail(err); return null; }
    };
    f.querySelector("[data-pass]").onclick = async () => {
      const pw = await newPassword();
      if (pw) { await copyText(loginText(data.site_url, f.dataset.username, pw)); toast("تم تغيير كلمة السر — ونُسخت بيانات الدخول لإرسالها"); }
    };
    // copy the link, username and password, ready to paste in WhatsApp
    f.querySelector("[data-copy]").onclick = async () => {
      let pw = knownPw.get(f.dataset.username);
      if (!pw) {
        if (!confirm(`كلمة السر لا تُحفظ في البرنامج لأمان الحساب.\nتعيين كلمة سر جديدة لـ ${f.dataset.username} ونسخها مع الرابط؟\n(اضغط «إلغاء» لنسخ الرابط واسم المستخدم فقط)`)) {
          await copyText(loginText(data.site_url, f.dataset.username)); toast("نُسخ الرابط واسم المستخدم"); return;
        }
        pw = await newPassword(); if (!pw) return;
      }
      await copyText(loginText(data.site_url, f.dataset.username, pw));
      toast(`نُسخت بيانات دخول ${f.dataset.username} — الصقها في واتساب`);
    };
    if (f.querySelector("[data-del]")) f.querySelector("[data-del]").onclick = async () => {   // the owner's e-mail account cannot be deleted here
      if (!confirm(`حذف المستخدم «${f.dataset.username}»؟ لن يستطيع الدخول إلى صفحة الهاتف بعدها.`)) return;
      try { await api(`/api/phone-users/${f.dataset.id}`, { method: "DELETE" }); toast("حُذف المستخدم"); phoneUsers(el); }
      catch (err) { fail(err); }
    };
  });
  const nf = box.querySelector("#pu-new");
  nf.onsubmit = async (e) => {
    e.preventDefault();
    const msg = nf.querySelector("#pu-msg");
    try {
      const uname = nf.elements.username.value.trim().toLowerCase(), pw = nf.elements.password.value;
      await api("/api/phone-users", { method: "POST", body: { username: uname, password: pw, reports: picked(nf), ...extras(nf) } });
      knownPw.set(uname, pw);
      await copyText(loginText(data.site_url, uname, pw));
      toast("أُضيف المستخدم — ونُسخت بيانات دخوله لإرسالها");
      phoneUsers(el);
    } catch (err) { if (/رمز/.test(err.message)) authError(el, err); else msg.innerHTML = `<span class="neg">${esc(err.message)}</span>`; }
  };
}

function authError(el, err) {
  toast(err.message);
  if (/رمز/.test(err.message)) { sessionStorage.removeItem("pin"); lockScreen(el); }
}

// ---------- stock settings ----------
async function settingsForm(el) {
  const s = await getJSON("/api/settings");
  const form = el.querySelector("#sf");
  const fill = (v) => {
    form.innerHTML = FIELDS.map(([k, label, hint]) => `
      <div class="f"><label for="set-${k}">${label}</label><input id="set-${k}" type="number" name="${k}" min="1" max="365" value="${v[k]}" required${hint ? ` aria-describedby="hint-${k}"` : ""}>
      ${hint ? `<div class="sub" id="hint-${k}">${hint}</div>` : ""}</div>`).join("") + `
      <div class="form-actions"><button class="primary" type="submit">حفظ إعدادات المخزون</button> <button type="button" id="reset" class="secondary">استرجاع الافتراضي</button>
      <span id="msg" class="muted" role="status"></span></div>`;
    form.querySelector("#reset").onclick = () => fill(DEFAULTS);
  };
  fill(s);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(FIELDS.map(([k]) => [k, Number(form.elements[k].value)]));
    try {
      await api("/api/settings", { method: "PUT", body });
      form.querySelector("#msg").textContent = "تم الحفظ — الحالات أعيد حسابها";
      window.__reloadNow();
    } catch (err) { authError(el, err); }
  };
}

// ---------- the code ----------
function pinForm(el, pinSet) {
  const f = el.querySelector("#pf");
  const msg = f.querySelector("#pmsg");
  f.onsubmit = async (e) => {
    e.preventDefault();
    const nw = f.elements.new.value;
    if (!PIN_RE.test(nw)) { msg.innerHTML = `<span class="neg">الرمز من 4 إلى 8 أرقام</span>`; return; }
    if (nw !== f.elements.again.value) { msg.innerHTML = `<span class="neg">الرمزان غير متطابقين</span>`; return; }
    try {
      await api("/api/pin", { method: "PUT", body: { old: f.elements.old?.value || null, new: nw } });
      sessionStorage.setItem("pin", nw);
      toast(pinSet ? "تم تغيير الرمز" : "تم إنشاء الرمز — الإعدادات محمية الآن");
      page(el, true);
    } catch (err) { msg.innerHTML = `<span class="neg">${esc(err.message)}</span>`; }
  };
}

export default { render, needsItems: false };
