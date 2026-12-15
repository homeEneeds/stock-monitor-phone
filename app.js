// Router, live polling and data loading.
import { state, getJSON, parseHash, loadShortage, loadSuppliers, loadClasses, onClasses, toast, esc, REPORTS, loadReportLock, needsReportPass, unlockReports, lockReports, routeAllowed, lockKey } from "./core.js";
import home from "./landing.js";
import store from "./store.js";
import overview from "./overview.js";
import shortage from "./shortage.js";
import items from "./items.js";
import soon from "./soon.js";
import item from "./item.js";
import moves from "./moves.js";
import settings from "./settings.js";
import check from "./check.js";
import costs from "./costs.js";
import { sales, buys } from "./trade_reports.js";
import pricelist from "./pricelist.js";
import users from "./users.js";
import reports from "./reports.js";
import { icon, logo } from "./icons.js";

const SCREENS = { home, store, overview, shortage, items, soon, item, moves, settings, check, costs, sales, buys, pricelist, users, reports };
// every report lives under «التقارير» in the top bar
const REPORT_TAB = new Set(["reports", "overview", "items", "soon", "pricelist", "moves", "costs", "sales", "buys", "check", "users"]);
const view = document.getElementById("view");
// classifications load (or change) after a screen is drawn: let it redraw what shows them
onClasses(() => { if (!state.data || !current) return; if (current.onClasses) current.onClasses(view, parseHash()); else current.onData?.(view, parseHash()); });
const banner = document.getElementById("banner");
const liveDot = document.getElementById("live-dot");
const liveText = document.getElementById("live-text");
const refreshLbl = document.querySelector("#refresh .lbl");
const moreBtn = document.getElementById("more-btn");
const sheet = document.getElementById("more-sheet");
const sheetBack = document.getElementById("sheet-back");
let current = null;
let openRoute = null;   // route on screen, to lock a locked report again once you leave it
let pollTimer = null;

// Shell: icons are injected into the static placeholders; the «المزيد» sheet is the small-screen overflow menu.
document.querySelectorAll("[data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 20); });
const shortCount = document.getElementById("short-count");
const shortCountM = document.getElementById("short-count-m");
if (shortCount && shortCountM) new MutationObserver(() => { shortCountM.textContent = shortCount.textContent; }).observe(shortCount, { childList: true, characterData: true, subtree: true });
function closeSheet(restoreFocus = false) {
  if (!sheet || sheet.hidden) return;
  sheet.hidden = true; sheetBack.hidden = true;
  moreBtn.setAttribute("aria-expanded", "false");
  if (restoreFocus) moreBtn.focus();
}
moreBtn?.addEventListener("click", () => {
  if (!sheet.hidden) return closeSheet(true);
  sheet.hidden = false; sheetBack.hidden = false;
  moreBtn.setAttribute("aria-expanded", "true");
  sheet.querySelector("a")?.focus();
});
sheetBack?.addEventListener("click", () => closeSheet(true));
sheet?.addEventListener("click", (e) => { if (e.target.closest("a")) closeSheet(); });
window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(true); });
window.matchMedia("(min-width: 900px)").addEventListener("change", (e) => { if (e.matches) closeSheet(); });

async function loadItems() {
  const prev = state.data ? new Map(state.data.rows.map((r) => [r.code, r.total])) : null;
  const data = await getJSON("/api/items");
  state.changedCodes = new Set();
  if (prev) for (const r of data.rows) if (prev.has(r.code) && prev.get(r.code) !== r.total) state.changedCodes.add(r.code);
  state.data = data;
  state.lastFetch = Date.now();
}

function setDb(ok, msg) {
  state.dbOk = ok;
  liveDot.className = "dot " + (ok ? "ok" : "down");
  banner.hidden = ok;
  if (!ok) banner.textContent = msg || "انقطع الاتصال بقاعدة سبيدو — البيانات المعروضة هي آخر نسخة محمّلة. سيعاد الاتصال تلقائياً.";
}

function renderRoute() {
  if (parseHash().route === "soon") { history.replaceState(null, "", "#/items?view=soon"); }   // «قريبة النفاد» now lives in «كل المواد»
  if (!routeAllowed(parseHash().route)) { location.hash = "#/" + firstRoute(); return; }
  const { route } = parseHash();
  const screen = SCREENS[route] || home;
  const tab = route === "item" || route === "store" ? "home" : REPORT_TAB.has(route) ? "reports" : route;
  document.querySelectorAll("a[data-route]").forEach((a) => {
    const on = a.dataset.route === tab;
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  if (moreBtn) {   // «المزيد» shows it holds the current route when that route lives in the sheet
    const inSheet = !!sheet?.querySelector(`a[data-route="${tab}"]`);
    moreBtn.classList.toggle("active", inSheet);
    if (inSheet) moreBtn.setAttribute("data-current", "true"); else moreBtn.removeAttribute("data-current");
  }
  closeSheet();
  // a locked report locks again once you leave it, unless it is still open in a tab
  const isLocked = (r) => state.reportLock.locked.includes(lockKey(r));
  if (openRoute && isLocked(openRoute) && route !== openRoute && !tabs.some((t) => isLocked(t.route))) lockReports();
  noteTab();
  if (openRoute === "settings" && route !== "settings") sessionStorage.removeItem("pin");   // settings ask for the code again
  openRoute = route;
  if (needsReportPass(route)) { current = null; return reportLockScreen(route); }
  current = screen;
  view.innerHTML = "";
  if (!state.data && screen.needsItems !== false) {
    view.innerHTML = `<div class="empty">جارِ تحميل البيانات من سبيدو…</div>`;
    return;
  }
  screen.render(view, parseHash());
  if (pendingScroll !== null) { const y = pendingScroll; pendingScroll = null; requestAnimationFrame(() => window.scrollTo(0, y)); setTimeout(() => { if (window.scrollY < y) window.scrollTo(0, y); }, 900); }   // again once the report's data has filled the page
}

// ---------- open reports (تبويبات): several reports stay open at once, each with its own filters and scroll ----------
// Opening a report adds a tab; a tab keeps the report's address (its filters live in it) and where you had scrolled.
// «نافذة جديدة» opens the report in a window of its own, signed in, to see two reports side by side.
const TAB_KEY = "sm_tabs";
const TAB_INFO = { overview: ["لوحة القيادة", "chart"], items: ["كل المواد", "table"], pricelist: ["المواد والأسعار", "tag"],
  moves: ["الحركات", "moves"], sales: ["المبيعات", "trade"], buys: ["المشتريات", "truck"], costs: ["كلف", "coins"],
  check: ["فحص البيانات", "check-circle"], users: ["المستخدمون", "user"] };
let tabs = [];
try { tabs = JSON.parse(sessionStorage.getItem(TAB_KEY) || "[]").filter((t) => TAB_INFO[t.route]); } catch { tabs = []; }
let activeTab = null;   // route of the tab on screen
const tabsEl = document.getElementById("rtabs");
const saveTabs = () => sessionStorage.setItem(TAB_KEY, JSON.stringify(tabs));
function noteTab() {
  const { route } = parseHash();
  const prev = tabs.find((t) => t.route === activeTab);
  if (prev && prev.route !== route) prev.scroll = window.scrollY;
  if (TAB_INFO[route] && routeAllowed(route)) {
    let t = tabs.find((x) => x.route === route);
    if (!t) { t = { route, hash: location.hash, scroll: 0 }; tabs.push(t); if (tabs.length > 8) tabs.shift(); }
    t.hash = location.hash;
    activeTab = route;
  } else activeTab = null;
  saveTabs(); drawTabs();
}
function drawTabs() {
  if (!tabsEl) return;
  tabsEl.hidden = !tabs.length;
  tabsEl.innerHTML = tabs.map((t) => {
    const [name, ic] = TAB_INFO[t.route]; const on = t.route === activeTab;
    return `<div class="rtab${on ? " on" : ""}"><a href="${esc(t.hash)}" data-tab="${t.route}" ${on ? 'aria-current="page"' : ""}>${icon(ic, 16)}<span>${name}</span></a>`
      + `<button type="button" class="rtab-x" data-close="${t.route}" aria-label="إغلاق ${name}" title="إغلاق">${icon("x", 14)}</button></div>`;
  }).join("")
    + (activeTab ? `<button type="button" class="rtab-win" id="rtab-win" title="افتح هذا التقرير في نافذة ثانية لترى تقريرين جنباً إلى جنب">${icon("window", 16)}<span>نافذة جديدة</span></button>` : "");
  tabsEl.querySelectorAll("[data-tab]").forEach((a) => a.onclick = (e) => {
    e.preventDefault();
    const t = tabs.find((x) => x.route === a.dataset.tab);
    if (!t || t.route === activeTab) return;
    pendingScroll = t.scroll || 0;
    location.hash = t.hash;
  });
  tabsEl.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => {
    const i = tabs.findIndex((x) => x.route === b.dataset.close);
    if (i < 0) return;
    const wasOn = tabs[i].route === activeTab;
    tabs.splice(i, 1); saveTabs();
    if (wasOn) { const next = tabs[i] || tabs[i - 1]; pendingScroll = next?.scroll || 0; location.hash = next ? next.hash : "#/reports"; }
    else { drawTabs(); tabsEl.querySelector(".rtab.on a")?.focus(); }
    if (!tabs.some((t) => state.reportLock.locked.includes(lockKey(t.route))) && !(activeTab && state.reportLock.locked.includes(lockKey(activeTab)))) lockReports();
  });
  tabsEl.querySelector("#rtab-win")?.addEventListener("click", () => {
    // the new window starts with a copy of this window's session (so it stays signed in) holding only this report's tab
    const all = sessionStorage.getItem(TAB_KEY);
    sessionStorage.setItem(TAB_KEY, JSON.stringify(tabs.filter((t) => t.route === activeTab)));
    const w = window.open(location.href, "_blank", "popup,width=1280,height=860");
    sessionStorage.setItem(TAB_KEY, all);
    if (!w) toast("المتصفح منع فتح نافذة جديدة — اسمح بالنوافذ المنبثقة لهذا البرنامج");
  });
}
let pendingScroll = null;   // where to put the page after a tab switch redraws it

// A report chosen in settings as locked opens only with the report password.
function reportLockScreen(route) {
  view.innerHTML = `<div class="lock-wrap"><section class="win lockbox" aria-labelledby="rl-title">
      <div class="win-head"><span class="lock-chip">${icon("lock", 16)}</span><h2 id="rl-title">تقرير «${esc({ sales: "المبيعات", buys: "المشتريات" }[route] || REPORTS[route])}» مقفل</h2></div>
      <div class="win-body">
        <span class="lock-big" aria-hidden="true">${icon("lock", 40)}</span>
        <form id="rlf">
          <div class="f"><label for="rpass">كلمة سر التقارير</label>
          <input id="rpass" type="password" autocomplete="off" maxlength="64" aria-describedby="rlmsg"></div>
          <button class="primary" type="submit">${icon("unlock", 18)}<span>فتح التقرير</span></button>
        </form>
        <div id="rlmsg" class="neg" role="alert"></div>
        <p class="sub lock-hint">تُحدَّد التقارير المقفلة وكلمة سرها من «الإعدادات».</p>
      </div>
    </section></div>`;
  const input = view.querySelector("#rpass");
  input.focus();
  view.querySelector("#rlf").onsubmit = async (e) => {
    e.preventDefault();
    if (await unlockReports(input.value)) renderRoute();
    else { view.querySelector("#rlmsg").textContent = "كلمة السر غير صحيحة"; input.select(); }
  };
}

async function poll() {
  clearTimeout(pollTimer);
  try {
    const m = await getJSON("/api/marker");
    if (!m.db_ok) {
      setDb(false);
    } else {
      const wasDown = state.dbOk === false;
      setDb(true);
      state.lastPoll = Date.now();
      if (m.marker !== state.marker || !state.data || wasDown) {
        const first = !state.data;
        await loadItems();
        state.marker = m.marker;
        if (!first) { liveDot.classList.add("flash"); setTimeout(() => liveDot.classList.remove("flash"), 900); }
        if (first) renderRoute();
        else if (current?.onData) current.onData(view, parseHash());
      }
    }
  } catch (e) {
    setDb(false, "تعذر الوصول إلى برنامج رَصيد أو إلى سبيدو: " + e.message);
  }
  const secs = state.data?.settings?.poll_seconds || 5;
  pollTimer = setTimeout(poll, secs * 1000);
}

const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s} ثانية` : `${Math.round(s / 60)} دقيقة`; };
setInterval(() => {
  if (!state.lastPoll) return;
  liveText.textContent = state.dbOk === false ? "غير متصل بسبيدو"
    : state.lastFetch ? `متصل — آخر تغيير قبل ${ago(state.lastFetch)}` : "متصل — جارِ تحميل البيانات…";
  liveText.title = liveText.textContent;
  liveText.parentElement.title = `آخر فحص لسبيدو قبل ${ago(state.lastPoll)} — يفحص كل ${state.data?.settings?.poll_seconds || 5} ثوانٍ`;
}, 1000);

window.addEventListener("hashchange", () => {
  const { route } = parseHash();
  // Same screen with new filter params is handled by the screen itself (no full re-render).
  if (current && SCREENS[route] === current && current.onParams) { noteTab(); current.onParams(view, parseHash()); }
  else renderRoute();
});

export function reloadNow() { state.marker = null; return poll(); }
window.__reloadNow = reloadNow;
window.__renderRoute = renderRoute;

// Manual refresh button: fetch everything from Speedo now and redraw the open screen (search and filters are kept).
const refreshBtn = document.getElementById("refresh");
refreshBtn.onclick = async () => {
  refreshBtn.classList.add("busy");
  refreshLbl.textContent = "جارِ التحديث…";
  try {
    await Promise.all([reloadNow(), loadShortage(), loadSuppliers(), loadClasses().catch(() => {})]);
    if (state.dbOk === false) throw new Error("لا يوجد اتصال بسبيدو");
    if (!current?.onData) renderRoute();
    toast("تم التحديث — البيانات مطابقة لسبيدو الآن");
  } catch (e) {
    toast("تعذر التحديث: " + e.message);
  } finally {
    refreshBtn.classList.remove("busy");
    refreshLbl.textContent = "تحديث";
  }
};
// F5-style shortcut that keeps the screen: Ctrl+R / F5 would reload the whole page, so offer Alt+R.
window.addEventListener("keydown", (e) => { if (e.altKey && (e.key === "r" || e.key === "ر")) refreshBtn.click(); });

// ---------- sign-in on the PC (الدخول بحساب): asked only when the owner turned it on in settings ----------
function firstRoute() {
  const me = state.me;
  if (!me || me.admin) return "home";
  const rep = me.start_report || me.reports?.[0];
  return rep || "home";
}
function showLogin() {
  if (document.getElementById("pc-login")) return;
  clearTimeout(pollTimer);
  const box = document.createElement("div");
  box.id = "pc-login";
  box.innerHTML = `<form class="win lockbox" aria-labelledby="pl-title">
      <div class="win-head"><span class="lock-chip">${icon("lock", 16)}</span><h2 id="pl-title">رَصيد — تسجيل الدخول</h2></div>
      <div class="win-body">
        <div class="login-logo">${logo(64)}<b>رَصيد</b><span>مخزونك لحظة بلحظة</span></div>
        <div class="f"><label for="pl-user">اسم المستخدم</label><input id="pl-user" autocomplete="username" autocapitalize="none" spellcheck="false" dir="ltr" required></div>
        <div class="f"><label for="pl-pass">كلمة السر</label><input id="pl-pass" type="password" autocomplete="current-password" required></div>
        <button class="primary" type="submit">${icon("unlock", 18)}<span>دخول</span></button>
        <div id="pl-msg" class="neg" role="alert"></div>
        <p class="sub lock-hint">المدير: اسم المستخدم <b dir="ltr">admin</b> وكلمة السر هي رمز الإعدادات.</p>
      </div></form>`;
  document.body.append(box);
  const form = box.querySelector("form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button"); btn.disabled = true;
    try {
      const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.querySelector("#pl-user").value, password: form.querySelector("#pl-pass").value }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.detail || "تعذر الدخول");
      sessionStorage.setItem("sm_fresh", "1");
      sessionStorage.setItem(WIN_KEY, "1");
      location.hash = ""; location.reload();
    } catch (err) { form.querySelector("#pl-msg").textContent = err.message; btn.disabled = false; }
  };
  box.querySelector("#pl-user").focus();
}
window.__showLogin = showLogin;
const WIN_KEY = "sm_win";   // set when this window signed in

function applyAccount() {
  const me = state.me;
  let st = document.getElementById("acct-style");
  if (!st) { st = document.createElement("style"); st.id = "acct-style"; document.head.append(st); }
  const hide = [...new Set([...document.querySelectorAll("a[data-route]")].map((a) => a.dataset.route))].filter((r) => !routeAllowed(r));
  st.textContent = hide.map((r) => `a[data-route="${r}"]`).join(",") + (hide.length ? "{display:none!important}" : "")
    + (routeAllowed("shortage") ? "" : "#short-count,#short-count-m{display:none!important}");
  // a menu heading with none of its links left is hidden too
  document.querySelectorAll(".tab-group").forEach((g) => {
    let n = g.nextElementSibling, any = false;
    while (n && !n.classList.contains("tab-group") && !n.classList.contains("tab-sep")) { if (n.matches("a[data-route]") && routeAllowed(n.dataset.route)) any = true; n = n.nextElementSibling; }
    g.style.display = any ? "" : "none";
    const sep = g.previousElementSibling;
    if (sep?.classList.contains("tab-sep")) sep.style.display = any ? "" : "none";
  });
  if (!me) return;
  const foot = document.querySelector(".rail-foot");
  const who = document.createElement("div");
  who.id = "who";
  who.innerHTML = `<span class="who-name">${icon("user", 16)}<span>${esc(me.label)}</span></span><button type="button" id="logout">خروج</button>`;
  foot.prepend(who);
  who.querySelector("#logout").onclick = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    location.hash = ""; location.reload();
  };
  if (sessionStorage.getItem("sm_fresh")) { sessionStorage.removeItem("sm_fresh"); location.hash = "#/" + firstRoute(); }
  // usage log: one ping a minute while the page is on screen («المستخدمون» shows the hours)
  const ping = () => { if (document.visibilityState === "visible") fetch("/api/auth/ping", { method: "POST" }).catch(() => {}); };
  ping(); setInterval(ping, 60000);
  document.addEventListener("visibilitychange", ping);
}

// ---------- «المظهر»: theme, light / dark and text size, saved on this device ----------
const LOOK_KEY = "sm_look";
const getLook = () => { try { return { mode: "light", fs: "m", ...JSON.parse(localStorage.getItem(LOOK_KEY) || "{}"), theme: "ledger" }; } catch { return { theme: "ledger", mode: "light", fs: "m" }; } };
const darkMq = window.matchMedia("(prefers-color-scheme: dark)");
function applyLook(l = getLook()) {
  const d = document.documentElement;
  d.dataset.theme = l.theme; d.dataset.fs = l.fs;
  d.dataset.mode = l.mode === "dark" || (l.mode === "auto" && darkMq.matches) ? "dark" : "light";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(d).getPropertyValue("--navy").trim() || "#1b2a4a";
}
darkMq.addEventListener("change", () => applyLook());
function openLook() {
  document.getElementById("look-pop")?.remove();
  const l = getLook();
  const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, t]) =>
    `<button type="button" class="pill${l[key] === v ? " on" : ""}" data-k="${key}" data-v="${v}" aria-pressed="${l[key] === v}">${t}</button>`).join("")}</div>`;
  const pop = document.createElement("div");
  pop.id = "look-pop"; pop.className = "look-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "المظهر");
  pop.innerHTML = `<h2><span>المظهر</span><button type="button" class="icon-btn" id="look-x" aria-label="إغلاق">${icon("x", 16)}</button></h2>
    <div class="look-row"><span>الإضاءة</span>${seg("mode", [["light", "نهاري"], ["dark", "ليلي"], ["auto", "تلقائي"]])}</div>
    <div class="look-row"><span>حجم الخط</span>${seg("fs", [["m", '<span class="fs-a" style="font-size:13px">أ</span>'], ["l", '<span class="fs-a" style="font-size:16px">أ</span>'], ["xl", '<span class="fs-a" style="font-size:19px">أ</span>']])}</div>
    <p class="sub" style="margin:0">يُحفظ على هذا الجهاز فقط.</p>`;
  document.body.append(pop);
  pop.querySelectorAll("button[data-k]").forEach((b) => b.onclick = () => {
    const n = { ...getLook(), [b.dataset.k]: b.dataset.v };
    localStorage.setItem(LOOK_KEY, JSON.stringify(n)); applyLook(n); openLook();
    document.querySelector(`#look-pop button[data-k="${b.dataset.k}"][data-v="${b.dataset.v}"]`)?.focus();
  });
  const close = () => { pop.remove(); document.removeEventListener("keydown", esc); document.getElementById("look-btn")?.focus(); };
  const esc = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", esc);
  pop.querySelector("#look-x").onclick = close;
  pop.querySelector("button.on")?.focus();
}
{
  applyLook();
  const b = document.createElement("button");
  b.type = "button"; b.id = "look-btn"; b.className = "look-btn"; b.title = "الوضع الليلي وحجم الخط";
  b.innerHTML = `${icon("sun", 18)}<span>المظهر</span>`; b.setAttribute("aria-label", "المظهر");
  b.onclick = () => (document.getElementById("look-pop") ? document.getElementById("look-pop").remove() : openLook());
  document.querySelector(".rail-foot")?.prepend(b);
}

sessionStorage.removeItem("pin");   // a reload also locks the settings again
// Closing the program signs out: the sign-in belongs to the window it was made in. sessionStorage lives as long as that
// window (a refresh keeps it); a window opened later, even while Edge still runs in the background, starts without it.
(async () => {
  try {
    const a = await getJSON("/api/auth/me");
    if (a.required && a.user && !sessionStorage.getItem(WIN_KEY)) {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      return showLogin();
    }
    if (a.required && !a.user) return showLogin();
    state.me = a.user || null;
  } catch { /* older server or offline: carry on */ }
  applyAccount();
  loadShortage().catch(() => {});
  loadSuppliers().catch(() => {}); loadClasses().catch(() => {});
  loadReportLock().catch(() => {}).finally(renderRoute);
  poll();
})();
