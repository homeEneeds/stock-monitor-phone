// Router, live polling and data loading.
import { state, getJSON, parseHash, loadShortage, loadSuppliers, toast, esc, REPORTS, loadReportLock, needsReportPass, unlockReports, lockReports } from "./core.js";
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
import trade from "./trade.js";
import pricelist from "./pricelist.js";
import { icon } from "./icons.js";

const SCREENS = { home, store, overview, shortage, items, soon, item, moves, settings, check, costs, trade, pricelist };
const view = document.getElementById("view");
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
  const { route } = parseHash();
  const screen = SCREENS[route] || home;
  const tab = route === "item" || route === "store" ? "home" : route;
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
  const wasLocked = openRoute && state.reportLock.locked.includes(openRoute);
  if (wasLocked && route !== openRoute) lockReports();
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
}

// A report chosen in settings as locked opens only with the report password.
function reportLockScreen(route) {
  view.innerHTML = `<div class="lock-wrap"><section class="win lockbox" aria-labelledby="rl-title">
      <div class="win-head"><span class="lock-chip">${icon("lock", 16)}</span><h2 id="rl-title">تقرير «${esc(REPORTS[route])}» مقفل</h2></div>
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
    setDb(false, "تعذر الوصول إلى برنامج مراقب المخازن أو إلى سبيدو: " + e.message);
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
  if (current && SCREENS[route] === current && current.onParams) current.onParams(view, parseHash());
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
    await Promise.all([reloadNow(), loadShortage(), loadSuppliers()]);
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

sessionStorage.removeItem("pin");   // a reload also locks the settings again
loadShortage().catch(() => {});
loadSuppliers().catch(() => {});
loadReportLock().catch(() => {}).finally(renderRoute);
poll();
