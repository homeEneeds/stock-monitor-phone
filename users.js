// المستخدمون — which accounts are active, when each one last used the program and how many hours a day (owner only).
import { getJSON, esc, fmtDate, parseHash, setParams, exportXlsx, today, localISO } from "./core.js";
import { icon } from "./icons.js";

const DEV = { phone: "الهاتف", pc: "الحاسوب" };
const hm = (min) => { if (!min) return "—"; const h = Math.floor(min / 60), m = min % 60; return h ? `${h} س${m ? ` ${m} د` : ""}` : `${m} د`; };
const timeOf = (iso) => (iso ? iso.slice(11, 16) : "");
const dayStr = (iso) => (iso ? `${fmtDate(iso.slice(0, 10))} ${timeOf(iso)}` : "—");

function summarize(data) {
  const t = today(), week = localISO(new Date(Date.now() - 6 * 86400000));
  const by = new Map(data.accounts.map((a) => [a.username, { ...a, total: 0, todayMin: 0, weekMin: 0, days: new Map(), last: null, lastDev: null }]));
  for (const r of data.rows) {
    if (!by.has(r.username)) by.set(r.username, { username: r.username, label: r.username, devices: null, total: 0, todayMin: 0, weekMin: 0, days: new Map(), last: null, lastDev: null });
    const u = by.get(r.username);
    u.total += r.minutes;
    if (r.day === t) u.todayMin += r.minutes;
    if (r.day >= week) u.weekMin += r.minutes;
    const d = u.days.get(r.day) || { day: r.day, phone: 0, pc: 0, from: null, to: null };
    d[r.device === "phone" ? "phone" : "pc"] += r.minutes;
    if (r.first_seen && (!d.from || r.first_seen < d.from)) d.from = r.first_seen;
    if (r.last_seen && (!d.to || r.last_seen > d.to)) d.to = r.last_seen;
    u.days.set(r.day, d);
    if (r.last_seen && (!u.last || r.last_seen > u.last)) { u.last = r.last_seen; u.lastDev = r.device; }
  }
  for (const u of by.values()) {
    u.activeDays = u.days.size;
    u.avg = u.activeDays ? Math.round(u.total / u.activeDays) : 0;
    u.active = !!u.last && u.last.slice(0, 10) >= week;
  }
  return [...by.values()];
}

async function load(el) {
  const p = parseHash().params;
  const days = Number(el.querySelector("#u-days").value) || 30;
  const box = el.querySelector("#u-body");
  box.innerHTML = `<div class="empty">جارِ التحميل…</div>`;
  let data;
  try { data = await getJSON(`/api/usage?days=${days}`); }
  catch (e) {
    if (/رمز/.test(e.message)) return pinForm(el);
    box.innerHTML = `<div class="empty neg">${esc(e.message)}</div>`; return;
  }
  el._data = data; el._list = summarize(data);
  el.querySelector("#u-note").innerHTML = data.note ? `<div class="card-note n-hint">${icon("info", 18)}<span>سجل الهاتف غير متاح بعد: ${esc(data.note)}</span></div>` : "";
  draw(el, p.get("user"));
}

function draw(el, openUser) {
  const q = el.querySelector("#u-q").value.trim().toLowerCase();
  const dev = el.querySelector("#u-dev").value, st = el.querySelector("#u-st").value;
  const days = Number(el.querySelector("#u-days").value) || 30;
  const all = el._list || [];
  const list = all.filter((u) => (!q || u.username.toLowerCase().includes(q) || (u.label || "").includes(q))
    && (!dev || (dev === "pc" ? ["pc", "both"].includes(u.devices) : dev === "phone" ? ["phone", "both"].includes(u.devices) : true))
    && (!st || (st === "on" ? u.active : !u.active)))
    .sort((a, b) => (b.last || "").localeCompare(a.last || ""));
  const devLabels = el._data?.devices || {};
  el.querySelector("#u-kpis").innerHTML = [
    ["الحسابات", all.length, ""],
    ["نشطة (آخر 7 أيام)", all.filter((u) => u.active).length, "استعملت البرنامج خلال الأسبوع"],
    ["ساعات اليوم", hm(all.reduce((a, u) => a + u.todayMin, 0)), "كل الحسابات"],
    [`ساعات آخر ${days} يوماً`, hm(all.reduce((a, u) => a + u.total, 0)), "كل الحسابات"],
  ].map(([l, n, s]) => `<div class="win kpi"><span class="kpi-l">${l}</span><span class="kpi-n fnum">${n}</span>${s ? `<span class="kpi-s">${s}</span>` : ""}</div>`).join("");
  el.querySelector("#u-count").textContent = list.length;
  const box = el.querySelector("#u-body");
  box.innerHTML = list.length ? `<table><thead><tr><th>الحساب</th><th>الحالة</th><th>يدخل من</th><th>آخر استعمال</th><th>اليوم</th><th>آخر 7 أيام</th><th>مجموع الفترة</th><th>متوسط اليوم</th><th>أيام الاستعمال</th></tr></thead><tbody>
    ${list.map((u) => `<tr class="u-row${openUser === u.username ? " open" : ""}" data-user="${esc(u.username)}" tabindex="0">
      <td class="name"><b dir="auto">${esc(u.label || u.username)}</b></td>
      <td><span class="u-st ${u.active ? "on" : "off"}">${u.active ? "نشط" : u.last ? "غير نشط" : "لم يستعمل"}</span></td>
      <td>${esc(devLabels[u.devices] || (u.devices ? u.devices : "—"))}</td>
      <td>${u.last ? `${dayStr(u.last)} <span class="sub">${DEV[u.lastDev] || ""}</span>` : "—"}</td>
      <td class="num">${hm(u.todayMin)}</td><td class="num">${hm(u.weekMin)}</td><td class="num">${hm(u.total)}</td>
      <td class="num">${hm(u.avg)}</td><td class="num">${u.activeDays || "—"}</td></tr>
      ${openUser === u.username ? `<tr class="u-detail"><td colspan="9">${detail(u)}</td></tr>` : ""}`).join("")}</tbody></table>`
    : `<div class="empty">${icon("user", 32)}لا حسابات تطابق البحث</div>`;
  box.querySelectorAll("tr.u-row").forEach((tr) => {
    const open = () => { const u = tr.dataset.user === openUser ? null : tr.dataset.user; const p = parseHash().params; if (u) p.set("user", u); else p.delete("user"); setParams(p); draw(el, u); };
    tr.onclick = open;
    tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
  });
}

function detail(u) {
  const days = [...u.days.values()].sort((a, b) => b.day.localeCompare(a.day));
  if (!days.length) return `<div class="sub">لا استعمال في هذه الفترة.</div>`;
  return `<table class="u-days"><thead><tr><th>اليوم</th><th>الهاتف</th><th>الحاسوب</th><th>المجموع</th><th>من</th><th>إلى</th></tr></thead><tbody>
    ${days.map((d) => `<tr><td>${fmtDate(d.day)}</td><td class="num">${hm(d.phone)}</td><td class="num">${hm(d.pc)}</td><td class="num"><b>${hm(d.phone + d.pc)}</b></td>
      <td class="num">${timeOf(d.from) || "—"}</td><td class="num">${timeOf(d.to) || "—"}</td></tr>`).join("")}</tbody></table>`;
}

function pinForm(el) {
  el.querySelector("#u-body").innerHTML = `<form class="u-pin" id="u-pin"><label for="u-pinv">هذا التقرير للمدير — أدخل رمز الإعدادات</label>
    <input id="u-pinv" type="password" inputmode="numeric" maxlength="8" autocomplete="off"><button class="primary" type="submit">فتح</button></form>`;
  const f = el.querySelector("#u-pin");
  f.querySelector("input").focus();
  f.onsubmit = (e) => { e.preventDefault(); sessionStorage.setItem("pin", f.querySelector("input").value); load(el); };
}

function render(el) {
  const p = parseHash().params;
  el.innerHTML = `
    <header class="page-head">
      <div class="ph-text"><h1 class="ph-title">المستخدمون</h1><p class="ph-sub">الحسابات النشطة، ومتى استُعمل البرنامج آخر مرة، وكم ساعة في اليوم — على الهاتف والحاسوب</p></div>
      <div class="ph-actions noprint">
        <button id="u-export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
        <button onclick="window.print()">${icon("printer", 18)}<span>طباعة</span></button>
      </div>
    </header>
    <section class="win noprint" style="margin-bottom:var(--s-4)">
      <div class="win-body filterbar">
        <label class="fld"><span>بحث</span><input id="u-q" type="search" placeholder="اسم الحساب" value="${esc(p.get("q") || "")}"></label>
        <label class="fld"><span>الفترة</span><select id="u-days">${[7, 30, 90].map((d) => `<option value="${d}" ${String(d) === (p.get("days") || "30") ? "selected" : ""}>آخر ${d} يوماً</option>`).join("")}</select></label>
        <label class="fld"><span>يدخل من</span><select id="u-dev"><option value="">الكل</option><option value="phone">الهاتف</option><option value="pc">الحاسوب</option></select></label>
        <label class="fld"><span>الحالة</span><select id="u-st"><option value="">الكل</option><option value="on">نشط</option><option value="off">غير نشط</option></select></label>
      </div>
    </section>
    <div id="u-note"></div>
    <div class="kpis" id="u-kpis" style="margin-bottom:var(--s-4)"></div>
    <section class="win rep">
      <div class="win-head"><h2>الحسابات</h2><span class="win-count" id="u-count">0</span><span class="sub u-hint">اضغط على حساب لترى استعماله يوماً بيوم</span></div>
      <div class="tablewrap" id="u-body"></div>
    </section>`;
  el.querySelector("#u-days").onchange = () => { const p = parseHash().params; p.set("days", el.querySelector("#u-days").value); setParams(p); load(el); };
  el.querySelector("#u-q").oninput = () => draw(el, parseHash().params.get("user"));
  el.querySelector("#u-dev").onchange = el.querySelector("#u-st").onchange = () => draw(el, parseHash().params.get("user"));
  el.querySelector("#u-export").onclick = () => exportXlsx("المستخدمون", ["الحساب", "الحالة", "آخر استعمال", "دقائق اليوم", "دقائق آخر 7 أيام", "دقائق الفترة", "متوسط دقائق اليوم", "أيام الاستعمال"],
    (el._list || []).map((u) => [u.label || u.username, u.active ? "نشط" : "غير نشط", u.last || "", u.todayMin, u.weekMin, u.total, u.avg, u.activeDays]));
  load(el);
}

export default { render, needsItems: false };
