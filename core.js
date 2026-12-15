// Shared state, API helpers and formatting.
import { icon } from "./icons.js";
export const STATUS = {
  negative: { label: "سالبة", hint: "رصيد أقل من صفر — خطأ إدخال في سبيدو" },
  out: { label: "نافدة", hint: "الرصيد صفر" },
  soon: { label: "ستنفد", hint: "تكفي أياماً قليلة أو تحت الحد الأدنى" },
  low: { label: "منخفضة", hint: "تكفي أقل من أسبوعين" },
  stagnant: { label: "راكدة", hint: "لها رصيد ولا تُباع" },
  ok: { label: "كافية", hint: "الرصيد مطمئن" },
  new: { label: "جديدة", hint: "معرّفة في سبيدو ولم يُشترَ منها شيء بعد" },
};
export const STATUS_ORDER = ["negative", "out", "soon", "low", "stagnant", "ok", "new"];

export const state = { data: null, dbOk: null, marker: null, lastFetch: null, changedCodes: new Set(), shortage: new Map(), suppliers: [], classes: [] };

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { ...(opts.body ? { "Content-Type": "application/json" } : {}),
               ...(sessionStorage.getItem("pin") ? { "X-Settings-Pin": sessionStorage.getItem("pin") } : {}) },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).detail || msg; } catch {}
    if (res.status === 401 && msg === "login") { window.__showLogin?.(); msg = "سجّل الدخول أولاً"; }
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return res;
}
export const getJSON = async (path) => (await api(path)).json();

// ---------- report lock (قفل التقارير) ----------
// The password is held only while the locked report is open: leaving it (or reloading the page) asks for it again.
// screens of each report an account may be given (الإعدادات -> المستخدمون)
export const REPORT_ROUTES = { home: ["home", "store", "item"], shortage: ["shortage"], overview: ["overview"], items: ["items", "soon", "item"],
  pricelist: ["pricelist", "item"], costs: ["costs"], moves: ["moves"], trade: ["sales", "buys"], check: ["check"], users: ["users"] };
export function routeAllowed(route) {
  const me = state.me;
  if (!me || me.admin) return true;
  if (route === "settings") return false;
  if (route === "reports") return ["overview", "items", "pricelist", "costs", "moves", "sales", "buys", "check", "users"].some(routeAllowed);
  return (me.reports || []).some((rep) => (REPORT_ROUTES[rep] || []).includes(route));
}
export const REPORTS = { costs: "كلف", trade: "المبيعات والمشتريات", overview: "لوحة القيادة", items: "كل المواد", moves: "الحركات", check: "فحص البيانات" };
state.reportLock = { set: false, locked: [] };
export async function loadReportLock() {
  state.reportLock = await getJSON("/api/report-lock");
  return state.reportLock;
}
let rpass = null;
export const reportPass = () => rpass || "";
export const reportUnlocked = () => rpass !== null;
// المبيعات and المشتريات share one lock and one account permission, kept under the old key "trade" (saved settings keep working)
export const lockKey = (route) => (route === "sales" || route === "buys" ? "trade" : route);
export function needsReportPass(route) {
  if (state.me?.admin) return false;   // the owner signed in with the settings code
  return state.reportLock.set && state.reportLock.locked.includes(lockKey(route)) && !reportUnlocked();
}
export async function unlockReports(pw) {
  const res = await fetch("/api/report-lock/check", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: pw }) });
  if (res.ok) rpass = pw;
  return res.ok;
}
export const lockReports = () => { rpass = null; };

const NF = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const NFC = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
export function fmt(n) {
  if (n === null || n === undefined || n === "") return "—";
  if (Math.abs(n) >= 1e6) return NFC.format(n);
  return NF.format(n);
}
export function numCell(n, { zeroDim = true } = {}) {
  const cls = n < 0 ? "neg" : n === 0 && zeroDim ? "zero" : "";
  return `<td class="num ${cls}">${fmt(n)}</td>`;
}
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const chip = (st) => `<span class="chip c-${st}" style="--c:var(--${st})" title="${esc(STATUS[st].hint)}">${STATUS[st].label}</span>`;
export function fmtDate(iso) {
  if (!iso) return "—";
  return iso.slice(0, 10).split("-").reverse().join("/");
}
export function daysAgo(iso) {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso + "T00:00:00").getTime()) / 86400000);
}
// Local calendar date (not UTC): Iraq is UTC+3, so toISOString() would give yesterday after midnight.
export const localISO = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = () => localISO();

export async function exportXlsx(title, columns, rows) {
  const res = await api("/api/export", { method: "POST", body: { title, columns, rows } });
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${title}-${today()}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Hash helpers: "#/items?q=x&status=out,soon"
export function parseHash() {
  const h = location.hash.slice(1) || "/home";
  const [path, qs] = h.split("?");
  const parts = path.split("/").filter(Boolean);
  return { route: parts[0] || "home", arg: parts[1], params: new URLSearchParams(qs || "") };
}
export function setParams(params, replace = true) {
  const { route, arg } = parseHash();
  const qs = params.toString();
  const h = `#/${route}${arg ? "/" + arg : ""}${qs ? "?" + qs : ""}`;
  if (replace) history.replaceState(null, "", h); else location.hash = h;
}

// ---------- shortage list (النواقص) ----------
const listeners = new Set();
export const onShortage = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function emitShortage() {
  const b = document.getElementById("short-count");
  if (b) b.textContent = state.shortage.size;
  listeners.forEach((fn) => fn());
}
export async function loadShortage() {
  const list = await getJSON("/api/shortage");
  state.shortage = new Map(list.map((x) => [x.code, x]));
  emitShortage();
}
export async function addShortage(code, fields = {}) {
  if (fields.supplier_id != null) itemSupplier.set(code, fields.supplier_id);   // the server remembers it too
  await api(`/api/shortage/${code}`, { method: "PUT", body: fields });
  await loadShortage();
}
export async function removeShortage(code) {
  await api(`/api/shortage/${code}`, { method: "DELETE" });
  await loadShortage();
}
export async function toggleShortage(row, anchor) {
  if (state.shortage.has(row.code)) {
    await removeShortage(row.code);
    toast(`أُزيلت «${row.name}» من النواقص`);
    return;
  }
  // An item with a fixed supplier goes straight in; otherwise ask once (the choice becomes its supplier).
  let sid = itemSupplierOf(row.code);
  if (sid === null) {
    sid = await pickSupplier(anchor, null);
    if (sid === undefined) return;                     // closed without choosing
  }
  await addShortage(row.code, { supplier_id: sid });
  const sup = supplierName(sid);
  toast(`أُضيفت «${row.name}» إلى النواقص${sup ? " — " + sup : ""}`, { undo: () => removeShortage(row.code) });
}

// ---------- classifications (التصنيفات): a main class with sub-classes, one class per item, kept in the app ----------
const itemClass = new Map();   // item code -> class id (a main class or a sub-class)
const classSubs = new Set();   // listeners: screens redraw when classes change
export const onClasses = (fn) => { classSubs.add(fn); return () => classSubs.delete(fn); };
export const classById = (id) => state.classes.find((c) => c.id === id) || null;
export const classOf = (code) => { const id = itemClass.get(code); return id != null && classById(id) ? id : null; };
export const mainClassOf = (code) => { const c = classById(classOf(code)); return c ? (c.parent_id ?? c.id) : null; };
export const mainClasses = () => state.classes.filter((c) => c.parent_id == null);
export const subClasses = (id) => state.classes.filter((c) => c.parent_id === id);
export const className = (id) => classById(id)?.name || "";
// «مطبخ ← قدور» for a sub-class, the name alone for a main one
export function classPath(id) {
  const c = classById(id); if (!c) return "";
  const m = c.parent_id != null ? classById(c.parent_id) : null;
  return m ? `${m.name} ← ${c.name}` : c.name;
}
export const NO_CLASS = "0";   // filter value for items without a class
// Does the item match a class filter value? A main class matches its sub-classes too; "0" is «غير مصنّفة».
export function inClass(code, v) {
  if (v === "" || v == null) return true;
  const id = classOf(code);
  if (String(v) === NO_CLASS) return id == null;
  if (id == null) return false;
  return String(id) === String(v) || String(classById(id).parent_id) === String(v);
}
// <option>s: each main class followed by its sub-classes (indented)
export function classOptions(selected = "", { none = true, all = "" } = {}) {
  const o = (v, t) => `<option value="${v}" ${String(selected) === String(v) ? "selected" : ""}>${esc(t)}</option>`;
  return (all ? o("", all) : "") + mainClasses().map((m) => o(m.id, m.name) + subClasses(m.id).map((s) => o(s.id, `   ↳ ${s.name}`)).join("")).join("")
    + (none ? o(NO_CLASS, "غير مصنّفة") : "");
}
export async function loadClasses() {
  const d = await getJSON("/api/classes");
  state.classes = d.classes || [];
  itemClass.clear();
  for (const x of d.items || []) itemClass.set(x.code, x.class_id);
  classSubs.forEach((fn) => fn());
}
export async function setItemsClass(codes, classId) {
  await api("/api/item-classes", { method: "PUT", body: { codes, class_id: classId } });
  for (const c of codes) { if (classId == null) itemClass.delete(c); else itemClass.set(c, classId); }
  classSubs.forEach((fn) => fn());
}
export async function addClass(name, parentId = null) {
  const { id } = await (await api("/api/classes", { method: "POST", body: { name, parent_id: parentId } })).json();
  await loadClasses();
  return id;
}

// ---------- suppliers (الموردين) ----------
const itemSupplier = new Map();   // item code -> its fixed supplier (مورد المادة)
export const itemSupplierOf = (code) => {
  const id = itemSupplier.get(code);
  return id != null && state.suppliers.some((s) => s.id === id) ? id : null;
};
export async function loadSuppliers() {
  const [sups, fixed] = await Promise.all([getJSON("/api/suppliers"), getJSON("/api/item-suppliers")]);
  state.suppliers = sups;
  itemSupplier.clear();
  for (const x of fixed) itemSupplier.set(x.code, x.supplier_id);
  emitShortage();
}
// Fix (or clear with null) the item's supplier; an item already in the shortage list moves with it.
export async function setItemSupplier(code, supplierId) {
  await api(`/api/item-suppliers/${code}`, { method: "PUT", body: { supplier_id: supplierId } });
  if (supplierId == null) itemSupplier.delete(code); else itemSupplier.set(code, supplierId);
  if (state.shortage.has(code)) await loadShortage();
}
export const supplierName = (id) => state.suppliers.find((s) => s.id === id)?.name || "";
export async function addSupplier(name, phone = "") {
  const { id } = await (await api("/api/suppliers", { method: "POST", body: { name, phone } })).json();
  await loadSuppliers();
  return id;
}

// Small menu next to the "+ للنواقص" button: choose the supplier, add a new one, or none.
// Resolves to a supplier id, null (no supplier) or undefined (closed).
export function pickSupplier(anchor, current) {
  document.querySelector(".suppick")?.remove();
  return new Promise((resolve) => {
    const box = document.createElement("div");
    box.className = "suppick win";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "اختيار المورد");
    box.innerHTML = `<div class="win-head"><h2 class="win-title sp-title">من أي مورد؟</h2><button type="button" class="icon-btn ghost win-act sp-close" aria-label="إغلاق" title="إغلاق (Esc)">${icon("x", 18)}</button></div>
      <div class="win-body sp-body">
        <div class="sp-list">${state.suppliers.map((s) =>
          `<button type="button" data-sid="${s.id}" class="pill ${s.id === current ? "on" : ""}">${esc(s.name)}</button>`).join("")}
          <button type="button" data-sid="" class="pill none">بدون مورد</button></div>
        <form class="sp-new"><input placeholder="اسم مورد جديد…" maxlength="80" aria-label="مورد جديد"><button class="primary">${icon("plus", 18).replace('class="ic"', 'class="ic ic-lime"')}<span>إضافة</span></button></form>
      </div>`;
    document.body.append(box);
    const r = anchor?.getBoundingClientRect();
    if (r) {
      box.style.top = `${Math.min(r.bottom + 6, innerHeight - box.offsetHeight - 8) + scrollY}px`;
      box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8))}px`;
    }
    const done = (v) => { box.remove(); document.removeEventListener("mousedown", outside, true); document.removeEventListener("keydown", esc_); resolve(v); };
    const outside = (e) => { if (!box.contains(e.target)) done(undefined); };
    const esc_ = (e) => { if (e.key === "Escape") done(undefined); };
    setTimeout(() => { document.addEventListener("mousedown", outside, true); document.addEventListener("keydown", esc_); });
    box.querySelector(".sp-close").onclick = () => done(undefined);
    box.querySelector(".sp-list").onclick = (e) => {
      const b = e.target.closest("[data-sid]"); if (!b) return;
      done(b.dataset.sid === "" ? null : Number(b.dataset.sid));
    };
    box.querySelector(".sp-new").onsubmit = async (e) => {
      e.preventDefault();
      const name = box.querySelector(".sp-new input").value.trim(); if (!name) return;
      try { done(await addSupplier(name)); } catch (err) { toast(err.message); }
    };
    (box.querySelector(".sp-list .on") || box.querySelector(".sp-list button")).focus();
  });
}

let toastTimer;
export function toast(msg, { undo } = {}) {
  const t = document.getElementById("toast");
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button type="button">تراجع</button>` : ""}`;
  t.hidden = false;
  if (undo) t.querySelector("button").onclick = () => { undo(); t.hidden = true; };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3500);
}

// ---------- stores & stagnant (shared by the landing and store screens) ----------
const STORE_ORDER = [0, 2, 1, 3];   // الرئيسي، نواب جديد، نواب قديم، البيت
export function orderedStores() {
  const rank = (c) => { const i = STORE_ORDER.indexOf(c); return i < 0 ? 99 : i; };
  return [...state.data.stores].sort((a, b) => rank(a.code) - rank(b.code) || a.code - b.code);
}
// Days without a sale; for an item never sold, counted from its last purchase.
export function idleDays(r) {
  const since = r.last_sale || r.last_purchase;
  return since ? Math.floor((Date.now() - new Date(since + "T00:00:00").getTime()) / 86400000) : Infinity;
}
export const isStagnant = (r, qty = r.total) => qty > 0 && idleDays(r) >= state.data.settings.stagnant_days;
