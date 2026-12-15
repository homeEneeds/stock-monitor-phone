// المبيعات and المشتريات — two reports on one engine. The server sends every invoice line of the period
// (/api/trade/lines); this screen filters them (store, group, class, supplier, seller) and then groups them by item,
// day, invoice, group, class, seller, hour or supplier, so the totals agree in every view.
import { state, api, esc, exportXlsx, fmtDate, localISO, reportPass, lockReports, needsReportPass, loadReportLock,
  setParams, itemSupplierOf, supplierName, inClass, classOf, classById, classOptions, mainClasses } from "./core.js";
import { normalize } from "./normalize.js";
import { icon } from "./icons.js";

const NF = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const NF0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const money = (n) => NF0.format(Math.round(n || 0));
const num = (n) => NF.format(Math.round((n || 0) * 100) / 100);
const pct = (a, b) => (b ? `<bdi>${NF.format(Math.round(a / b * 1000) / 10)}%</bdi>` : "—");
const params = () => new URLSearchParams(location.hash.split("?")[1] || "");
const PRESETS = { today: "اليوم", yesterday: "أمس", week: "هذا الأسبوع", month: "هذا الشهر", lastmonth: "الشهر الماضي", last30: "آخر 30 يوماً" };
const WEEKDAY = new Intl.DateTimeFormat("ar-IQ", { weekday: "long" });
const hourLabel = (h) => (h == null ? "—" : `${(h % 12) || 12}:00 ${h < 12 ? "ص" : "م"}`);

// ---------- the two reports ----------
const KINDS = {
  sales: {
    title: "المبيعات", noun: "مبيعات", word: "المبيعات",
    views: { items: ["حسب المادة", "table"], days: ["حسب اليوم", "chart"], bills: ["حسب الفاتورة", "list"],
      groups: ["حسب المجموعة", "boxes"], classes: ["حسب التصنيف", "layers"], users: ["حسب المستخدم", "user"], hours: ["حسب الساعة", "clock"] },
  },
  buys: {
    title: "المشتريات", noun: "مشتريات", word: "المشتريات",
    views: { items: ["حسب المادة", "table"], bills: ["حسب الفاتورة", "list"], days: ["حسب اليوم", "chart"],
      groups: ["حسب المجموعة", "boxes"], classes: ["حسب التصنيف", "layers"], suppliers: ["حسب المورد", "truck"] },
  },
};

// ---------- period ----------
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function presetRange(p) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  if (p === "today") return [t, t];
  if (p === "yesterday") return [addDays(t, -1), addDays(t, -1)];
  if (p === "week") return [addDays(t, -((t.getDay() + 1) % 7)), t];          // the week starts on Saturday
  if (p === "last30") return [addDays(t, -29), t];
  if (p === "lastmonth") return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)];
  return [new Date(t.getFullYear(), t.getMonth(), 1), t];                     // this month (default)
}
function period(p) {
  if (p.get("p") === "custom" && p.get("from") && p.get("to")) return { preset: "custom", from: p.get("from"), to: p.get("to") };
  const preset = PRESETS[p.get("p")] ? p.get("p") : "month";
  const [a, b] = presetRange(preset);
  return { preset, from: localISO(a), to: localISO(b) };
}
function previous(from, to) {   // the same number of days just before
  const a = new Date(from + "T00:00:00"), b = new Date(to + "T00:00:00");
  const days = Math.round((b - a) / 86400000) + 1;
  return { from: localISO(addDays(a, -days)), to: localISO(addDays(a, -1)) };
}

// ---------- data ----------
const cache = new Map();   // "kind|from|to" -> response
async function fetchLines(kind, from, to, fresh = false) {
  const key = `${kind}|${from}|${to}`;
  if (!fresh && cache.has(key)) return cache.get(key);
  const qs = new URLSearchParams({ kind, from, to });
  const res = await api(`/api/trade/lines?${qs}`, { headers: { "X-Report-Pass": encodeURIComponent(reportPass()) } });
  const data = await res.json();
  cache.set(key, data);
  return data;
}

// one line as an object: sales [date, hour, bill, user, store, item, qty, value, cost]; buys [date, bill, user, store, item, qty, value]
const asLine = (kind, l) => (kind === "sales"
  ? { date: l[0], hour: l[1], bill: String(l[2]), user: l[3], store: l[4], code: l[5], qty: l[6], value: l[7], cost: l[8] }
  : { date: l[0], hour: null, bill: l[1], user: l[2], store: l[3], code: l[4], qty: l[5], value: l[6], cost: 0 });

function filters(p) {
  return { store: p.get("store") ?? "", cat: p.get("cat") ?? "", cls: p.get("cls") ?? "", sup: p.get("sup") ?? "",
    user: p.get("user") ?? "", day: p.get("day") ?? "" };
}
function keep(f, rowOf) {
  return (x) => {
    if (f.store !== "" && String(x.store) !== f.store) return false;
    if (f.user && x.user !== f.user) return false;
    if (f.day && x.date !== f.day) return false;
    if (f.cat !== "" && String(rowOf(x.code)?.category_code ?? "none") !== f.cat) return false;
    if (f.sup !== "" && (f.sup === "none" ? itemSupplierOf(x.code) !== null : String(itemSupplierOf(x.code)) !== f.sup)) return false;
    return inClass(x.code, f.cls);
  };
}
function sum(lines) {
  const t = { value: 0, cost: 0, qty: 0, outQty: 0, retQty: 0, retValue: 0, bills: new Set(), retBills: new Set(), items: new Set() };
  for (const x of lines) {
    t.value += x.value; t.cost += x.cost; t.qty += x.qty; t.items.add(x.code);
    if (x.qty < 0 || x.value < 0) { t.retQty -= x.qty; t.retValue -= x.value; t.retBills.add(x.bill); }
    else { t.outQty += x.qty; t.bills.add(x.bill); }
  }
  t.profit = t.value - t.cost;
  return t;
}
function groupBy(lines, keyOf) {
  const g = new Map();
  for (const x of lines) { const k = keyOf(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  return g;
}

// ---------- columns ----------
// each column: key, label, cell(row) -> <td>, x(row) -> Excel value, val(row) -> sort value, foot(totals) -> <td> in the totals row
const td = (v, cls = "num") => `<td class="${cls}">${v}</td>`;
const subLine = (s) => (s ? `<div class="sub">${s}</div>` : "");
const bar = (v, max) => `<span class="sb-bar" aria-hidden="true"><i style="width:${max > 0 ? Math.max(2, Math.round(v / max * 100)) : 0}%"></i></span>`;

function itemColumns(kind, t, ctx) {
  const name = { key: "name", label: "المادة", val: (r) => r.name, x: (r) => r.name, foot: () => td("المجموع", "name"),
    cell: (r) => `<td class="name"><button type="button" class="linklike" data-item="${r.code}">${esc(r.name)}</button>${subLine(`${r.code}${r.barcode ? " · " + esc(r.barcode) : ""}`)}</td>` };
  const group = { key: "group", label: "المجموعة", val: (r) => r.group, x: (r) => r.group, cell: (r) => td(esc(r.group || "—"), "txt"), foot: () => td("", "txt") };
  const sup = { key: "sup", label: "المورد", val: (r) => r.sup, x: (r) => r.sup, cell: (r) => td(r.sup ? esc(r.sup) : `<span class="muted">—</span>`, "txt"), foot: () => td("", "txt") };
  const stock = { key: "stock", label: "الرصيد الآن", val: (r) => r.stock ?? -Infinity, x: (r) => r.stock ?? "",
    cell: (r) => td(r.stock == null ? "—" : `<span class="${r.stock <= 0 ? "neg" : ""}">${num(r.stock)}</span>`), foot: () => td("") };
  const qty = { key: "qty", label: kind === "sales" ? "الكمية المباعة" : "الكمية المشتراة", val: (r) => r.qty, x: (r) => r.qty,
    cell: (r) => td(`${num(r.qty)}${r.retQty ? subLine(`مرتجع ${num(r.retQty)}`) : ""}`), foot: () => td(`<b>${num(t.qty)}</b>`) };
  const share = { key: "share", label: "من المجموع", val: (r) => r.value, x: (r) => (t.value ? r.value / t.value : 0),
    cell: (r) => td(pct(r.value, t.value)), foot: () => td(t.value ? "100%" : "—") };
  if (kind === "sales") return [name, group, sup, qty,
    { key: "avg", label: "متوسط سعر البيع", val: (r) => (r.qty ? r.value / r.qty : 0), x: (r) => (r.qty ? r.value / r.qty : ""),
      cell: (r) => td(r.qty ? money(r.value / r.qty) : "—"), foot: () => td("") },
    { key: "value", label: "قيمة المبيعات", val: (r) => r.value, x: (r) => r.value, cell: (r) => td(`<b>${money(r.value)}</b>`), foot: () => td(`<b>${money(t.value)}</b>`) },
    { key: "profit", label: "الربح", val: (r) => r.profit, x: (r) => r.profit,
      cell: (r) => td(`<span class="${r.profit < 0 ? "neg" : ""}">${money(r.profit)}</span>${subLine(pct(r.profit, r.value))}`),
      foot: () => td(`<b>${money(t.profit)}</b>${subLine(pct(t.profit, t.value))}`) },
    share, stock];
  return [name, group, sup, qty,
    { key: "avg", label: "متوسط سعر الشراء", val: (r) => (r.qty ? r.value / r.qty : 0), x: (r) => (r.qty ? r.value / r.qty : ""),
      cell: (r) => td(r.qty ? money(r.value / r.qty) : "—"), foot: () => td("") },
    { key: "last", label: "آخر سعر شراء", val: (r) => r.last ?? -Infinity, x: (r) => r.last ?? "",
      cell: (r) => td(r.last == null ? "—" : `${money(r.last)}${r.prev != null && Math.round(r.prev) !== Math.round(r.last)
        ? `<div class="sub ${r.last > r.prev ? "up" : "down"}" title="السعر السابق ${money(r.prev)}">${icon(r.last > r.prev ? "chevron-up" : "chevron-down", 13)} كان ${money(r.prev)}</div>` : ""}`),
      foot: () => td("") },
    { key: "value", label: "قيمة المشتريات", val: (r) => r.value, x: (r) => r.value, cell: (r) => td(`<b>${money(r.value)}</b>`), foot: () => td(`<b>${money(t.value)}</b>`) },
    { key: "sale", label: "سعر البيع الآن", val: (r) => r.sale ?? -Infinity, x: (r) => r.sale ?? "",
      cell: (r) => td(r.sale ? `${money(r.sale)}${r.last ? subLine(`هامش ${pct(r.sale - r.last, r.sale)}`) : ""}` : "—"), foot: () => td("") },
    share, stock];
}

// a summary row (day, invoice, group, class, seller, hour, supplier): label + the usual sums
function groupColumns(kind, view, t, maxValue) {
  const label = { days: "اليوم", bills: "الفاتورة", groups: "المجموعة", classes: "التصنيف", users: "المستخدم", hours: "الساعة", suppliers: "المورد" }[view];
  const cols = [{ key: "label", label, val: (r) => r.sortKey ?? r.label, x: (r) => r.label, foot: () => td("المجموع", "name"),
    cell: (r) => `<td class="name">${view === "hours" ? `<b>${esc(r.label)}</b>` : `<button type="button" class="linklike" data-pick="${esc(r.key)}">${esc(r.label)}</button>`}${subLine(r.sub)}</td>` }];
  if (view === "bills") cols.push(
    { key: "user", label: "المستخدم", val: (r) => r.user, x: (r) => r.user, cell: (r) => td(esc(r.user), "txt"), foot: () => td("", "txt") },
    { key: "store", label: "المخزن", val: (r) => r.store, x: (r) => r.store, cell: (r) => td(esc(r.store), "txt"), foot: () => td("", "txt") });
  if (view !== "bills" && view !== "hours") cols.push({ key: "bills", label: "الفواتير", val: (r) => r.bills, x: (r) => r.bills, cell: (r) => td(num(r.bills)), foot: () => td(num(t.bills.size)) });
  if (view === "hours") cols.push({ key: "bills", label: "الفواتير", val: (r) => r.bills, x: (r) => r.bills, cell: (r) => td(num(r.bills)), foot: () => td(num(t.bills.size)) });
  if (view !== "days" && view !== "hours") cols.push({ key: "items", label: "المواد", val: (r) => r.items, x: (r) => r.items, cell: (r) => td(num(r.items)), foot: () => td(num(t.items.size)) });
  cols.push({ key: "qty", label: "القطع", val: (r) => r.qty, x: (r) => r.qty, cell: (r) => td(`${num(r.qty)}${r.retQty ? subLine(`مرتجع ${num(r.retQty)}`) : ""}`), foot: () => td(num(t.qty)) });
  cols.push({ key: "value", label: kind === "sales" ? "قيمة المبيعات" : "قيمة المشتريات", val: (r) => r.value, x: (r) => r.value,
    cell: (r) => `<td class="num"><b>${money(r.value)}</b>${["days", "hours", "groups", "classes", "users", "suppliers"].includes(view) ? bar(r.value, maxValue) : ""}</td>`,
    foot: () => td(`<b>${money(t.value)}</b>`) });
  if (kind === "sales") cols.push({ key: "profit", label: "الربح", val: (r) => r.profit, x: (r) => r.profit,
    cell: (r) => td(`<span class="${r.profit < 0 ? "neg" : ""}">${money(r.profit)}</span>${subLine(pct(r.profit, r.value))}`),
    foot: () => td(`<b>${money(t.profit)}</b>${subLine(pct(t.profit, t.value))}`) });
  if (["days", "users"].includes(view) && kind === "sales") cols.push({ key: "avgbill", label: "متوسط الفاتورة", val: (r) => (r.bills ? r.value / r.bills : 0),
    x: (r) => (r.bills ? r.value / r.bills : ""), cell: (r) => td(r.bills ? money(r.value / r.bills) : "—"), foot: () => td(t.bills.size ? money(t.value / t.bills.size) : "—") });
  if (view !== "bills") cols.push({ key: "share", label: "من المجموع", val: (r) => r.value, x: (r) => (t.value ? r.value / t.value : 0), cell: (r) => td(pct(r.value, t.value)), foot: () => td(t.value ? "100%" : "—") });
  return cols;
}

// ---------- rows per view ----------
function rowsFor(kind, view, lines, data, rowOf, storeName) {
  const summary = (key, list, extra) => { const s = sum(list); return { key, value: s.value, cost: s.cost, profit: s.profit, qty: s.qty, retQty: s.retQty,
    bills: s.bills.size || s.retBills.size, items: s.items.size, ...extra(s, list) }; };
  if (view === "items") {
    return [...groupBy(lines, (x) => x.code)].map(([code, list]) => {
      const r = rowOf(code), s = sum(list), pr = data.prices?.[code] || [];
      return { code, name: r?.name || `مادة ${code}`, barcode: r?.barcodes?.[0] || "", group: r?.category || "", sup: supplierName(itemSupplierOf(code)),
        stock: r ? r.total : null, sale: r?.sale_price ?? null, qty: s.qty, retQty: s.retQty, value: s.value, cost: s.cost, profit: s.profit,
        bills: s.bills.size, last: pr[0]?.[0] ?? null, lastDate: pr[0]?.[1] ?? null, prev: pr[1]?.[0] ?? null };
    });
  }
  if (view === "days") return [...groupBy(lines, (x) => x.date)].map(([d, list]) => summary(d, list, () => ({ label: fmtDate(d), sub: WEEKDAY.format(new Date(d + "T00:00:00")), sortKey: d })));
  if (view === "hours") return [...groupBy(lines, (x) => x.hour ?? -1)].map(([h, list]) => summary(String(h), list, () => ({ label: hourLabel(h < 0 ? null : h), sortKey: h })));
  if (view === "bills") return [...groupBy(lines, (x) => x.bill)].map(([b, list]) => {
    const ret = b.startsWith("R") || list.every((x) => x.value < 0);
    return summary(b, list, () => ({ label: `${ret ? "مرتجع " : ""}#${b.replace(/^R/, "")}`, sortKey: `${list[0].date} ${String(list[0].hour ?? 0).padStart(2, "0")} ${b.padStart(8, "0")}`,
      sub: `${fmtDate(list[0].date)}${list[0].hour != null ? " · " + hourLabel(list[0].hour) : ""}`, user: list[0].user, store: storeName(list[0].store) }));
  });
  if (view === "users") return [...groupBy(lines, (x) => x.user)].map(([u, list]) => summary(u, list, () => ({ label: u })));
  if (view === "groups") return [...groupBy(lines, (x) => String(rowOf(x.code)?.category_code ?? "none"))].map(([k, list]) =>
    summary(k, list, () => ({ label: rowOf(list[0].code)?.category || "بلا مجموعة" })));
  if (view === "classes") return [...groupBy(lines, (x) => { const c = classById(classOf(x.code)); return c ? String(c.parent_id ?? c.id) : "0"; })].map(([k, list]) =>
    summary(k, list, () => ({ label: k === "0" ? "غير مصنّفة" : classById(Number(k))?.name || "" })));
  if (view === "suppliers") return [...groupBy(lines, (x) => String(itemSupplierOf(x.code) ?? "none"))].map(([k, list]) =>
    summary(k, list, () => ({ label: k === "none" ? "بلا مورد" : supplierName(Number(k)), sub: `آخر شراء ${fmtDate(list.map((x) => x.date).sort().at(-1))}` })));
  return [];
}
const DEFAULT_SORT = { items: "value", days: "label", hours: "label", bills: "label", users: "value", groups: "value", classes: "value", suppliers: "value" };
const DEFAULT_DIR = { days: "desc", hours: "asc", bills: "desc" };

// ---------- KPIs ----------
function delta(now, before, hasPrev, neutral = false) {
  if (!hasPrev || !before) return "";
  const pc = Math.round((now - before) / Math.abs(before) * 100);
  if (!pc) return `<span class="kpi-d">مثل الفترة السابقة</span>`;
  return `<span class="kpi-d ${neutral ? "" : pc > 0 ? "good" : "bad"}">${icon(pc > 0 ? "chevron-up" : "chevron-down", 14)} ${Math.abs(pc)}% عن الفترة السابقة</span>`;
}
const kpi = (label, value, extra = "", cls = "") => `<div class="win kpi ${cls}"><span class="kpi-l">${label}</span><span class="kpi-n fnum">${value}</span>${extra}</div>`;
function kpis(kind, t, pt, hasPrev, days, priceUp) {
  if (kind === "sales") return [
    kpi("صافي المبيعات", money(t.value), delta(t.value, pt.value, hasPrev)),
    kpi("الربح", money(t.profit), `<span class="kpi-s">${t.value ? pct(t.profit, t.value) + " من المبيعات" : ""}</span>${delta(t.profit, pt.profit, hasPrev)}`),
    kpi("الفواتير", num(t.bills.size), `<span class="kpi-s">متوسط الفاتورة ${t.bills.size ? money((t.value + t.retValue) / t.bills.size) : "—"}</span>`),
    kpi("القطع المباعة", num(t.outQty), `<span class="kpi-s">${num(t.items.size)} مادة · معدل اليوم ${days ? money(t.value / days) : "—"}</span>`),
    kpi("المرتجعات", money(t.retValue), `<span class="kpi-s">${num(t.retQty)} قطعة${t.retBills.size ? ` في ${num(t.retBills.size)} فاتورة` : ""}</span>`),
  ];
  return [
    kpi("صافي المشتريات", money(t.value), delta(t.value, pt.value, hasPrev, true)),
    kpi("الفواتير", num(t.bills.size), `<span class="kpi-s">متوسط الفاتورة ${t.bills.size ? money((t.value + t.retValue) / t.bills.size) : "—"}</span>`),
    kpi("القطع المشتراة", num(t.outQty), `<span class="kpi-s">${num(t.items.size)} مادة</span>`),
    kpi("ارتفع سعرها", num(priceUp), `<span class="kpi-s">مواد آخر سعر شرائها أعلى من الذي قبله</span>`, priceUp ? "c-soon" : ""),
    kpi("مرتجعات للمورد", money(t.retValue), `<span class="kpi-s">${num(t.retQty)} قطعة</span>`),
  ];
}

// ---------- one item's or one invoice's lines (from the lines already loaded) ----------
function openLines(kind, title, sub, lines, rowOf, storeName, itemCode) {
  document.querySelector(".tr-dlg")?.remove(); document.querySelector(".tr-back")?.remove();
  const back = Object.assign(document.createElement("div"), { className: "tr-back" });
  const box = document.createElement("section");
  box.className = "win tr-dlg"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-labelledby", "trd-title");
  const byItem = itemCode != null;
  const s = sum(lines);
  const rows = [...lines].sort((a, b) => (b.date + String(b.hour ?? 0).padStart(2, "0") + b.bill).localeCompare(a.date + String(a.hour ?? 0).padStart(2, "0") + a.bill));
  box.innerHTML = `<div class="win-head"><h2 id="trd-title">${esc(title)}</h2><span class="win-count">${esc(sub)}</span>
      <button type="button" class="icon-btn ghost win-act" data-close aria-label="إغلاق" title="إغلاق (Esc)">${icon("x", 18)}</button></div>
    <div class="tablewrap"><table><thead><tr>${byItem ? "<th>التاريخ</th><th>الفاتورة</th>" : "<th>المادة</th>"}<th>المخزن</th>${byItem ? "<th>المستخدم</th>" : ""}
      <th>الكمية</th><th>سعر القطعة</th><th>الإجمالي</th>${kind === "sales" ? "<th>الربح</th>" : ""}</tr></thead><tbody>
      ${rows.map((x) => `<tr class="${x.value < 0 ? "is-ret" : ""}">${byItem
        ? `<td>${fmtDate(x.date)}${x.hour != null ? subLine(hourLabel(x.hour)) : ""}</td><td class="num">${x.value < 0 ? `<span class="chip c-out">مرتجع</span> ` : ""}#${esc(x.bill.replace(/^R/, ""))}</td>`
        : `<td class="name"><a href="#/item/${x.code}">${esc(rowOf(x.code)?.name || `مادة ${x.code}`)}</a>${subLine(x.code)}</td>`}
        <td>${esc(storeName(x.store))}</td>${byItem ? `<td>${esc(x.user)}</td>` : ""}
        <td class="num">${num(x.qty)}</td><td class="num">${x.qty ? money(x.value / x.qty) : "—"}</td><td class="num"><b>${money(x.value)}</b></td>
        ${kind === "sales" ? `<td class="num">${money(x.value - x.cost)}</td>` : ""}</tr>`).join("")}</tbody>
      <tfoot><tr><th colspan="${byItem ? 4 : 2}">المجموع</th><th class="num">${num(s.qty)}</th><th></th><th class="num">${money(s.value)}</th>${kind === "sales" ? `<th class="num">${money(s.profit)}</th>` : ""}</tr></tfoot></table></div>
    ${byItem ? `<div class="tr-dlg-foot"><a href="#/item/${itemCode}" class="link">${icon("forward", 16)} فتح بطاقة المادة</a></div>` : ""}`;
  document.body.append(back, box);
  const opener = document.activeElement;
  const close = () => { box.remove(); back.remove(); removeEventListener("keydown", onKey); opener?.focus?.(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  addEventListener("keydown", onKey);
  back.onclick = close; box.querySelector("[data-close]").onclick = close;
  box.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => { box.remove(); back.remove(); removeEventListener("keydown", onKey); }));
  box.querySelector("[data-close]").focus();
}

// ---------- the screen ----------
function make(kind) {
  const K = KINDS[kind];
  let token = 0;

  async function draw(el, { fresh = false } = {}) {
    const p = params();
    const classesOn = mainClasses().length > 0;
    let view = K.views[p.get("view")] ? p.get("view") : "items";
    if (view === "classes" && !classesOn) view = "items";
    const per = period(p), prev = previous(per.from, per.to), f = filters(p);
    const my = ++token;

    // controls reflect the URL
    el.querySelectorAll("[data-view]").forEach((b) => { const on = b.dataset.view === view; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    el.querySelector('[data-view="classes"]').hidden = !classesOn;
    el.querySelector("#t-preset").value = per.preset;
    el.querySelector("#t-dates").hidden = per.preset !== "custom";
    el.querySelector("#t-from").value = per.from; el.querySelector("#t-to").value = per.to;
    const nf = ["store", "cat", "cls", "sup", "user"].filter((k) => f[k] !== "").length;
    el.querySelector("#t-fn").textContent = nf || ""; el.querySelector("#t-fn").hidden = !nf;
    el.querySelector("#t-fsum").setAttribute("aria-label", `الفلاتر${nf ? ` — ${nf} مفعّل` : ""}`);
    el.querySelector("#t-period-txt").textContent = per.preset === "custom" ? `${fmtDate(per.from)} – ${fmtDate(per.to)}` : PRESETS[per.preset];
    el.querySelector("#t-store").value = f.store; el.querySelector("#t-sup").value = f.sup; el.querySelector("#t-cat").value = f.cat;
    const tc = el.querySelector("#t-cls"); tc.innerHTML = classOptions(f.cls, { all: "كل التصنيفات" }); tc.value = f.cls;
    el.querySelector("#t-cls-l").hidden = !classesOn;

    let data, prevData;
    try {
      [data, prevData] = await Promise.all([fetchLines(kind, per.from, per.to, fresh), fetchLines(kind, prev.from, prev.to, fresh)]);
    } catch (e) {
      if (/مقفل/.test(e.message)) { lockReports(); await loadReportLock().catch(() => {}); if (needsReportPass(kind)) return window.__renderRoute(); }
      el.querySelector(".tablewrap").innerHTML = `<div class="empty">${icon("alert", 32)}${esc(e.message)}</div>`;
      return;
    }
    if (my !== token || !document.contains(el.querySelector("#t-from"))) return;

    const rowsByCode = new Map((state.data?.rows || []).map((r) => [r.code, r]));
    const rowOf = (code) => rowsByCode.get(code);
    const stores = Object.fromEntries((state.data?.stores || []).map((s) => [s.code, s.name]));
    const storeName = (c) => stores[c] || "—";
    const all = data.lines.map((l) => asLine(kind, l));
    // the seller list comes from the period, before the seller filter
    if (kind === "sales") {
      const us = el.querySelector("#t-user");
      us.innerHTML = `<option value="">كل المستخدمين</option>` + [...new Set([...all.map((x) => x.user), ...(f.user ? [f.user] : [])])].sort((a, b) => a.localeCompare(b, "ar"))
        .map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join("");
      us.value = f.user;
    }
    const ok = keep(f, rowOf);
    let lines = all.filter(ok);
    const okPrev = keep({ ...f, day: "" }, rowOf);
    const prevLines = prevData.lines.map((l) => asLine(kind, l)).filter(okPrev);
    const t = sum(lines), pt = sum(prevLines);
    const hasPrev = !!data.first_date && prev.from >= data.first_date;
    const days = Math.round((new Date(per.to + "T00:00:00") - new Date(Math.max(new Date(per.from + "T00:00:00"), new Date((data.first_date || per.from) + "T00:00:00")))) / 86400000) + 1;
    const priceUp = kind === "buys" ? [...t.items].filter((c) => { const pr = data.prices?.[c]; return pr?.[1] && pr[0][0] > pr[1][0] + 0.5; }).length : 0;

    // summary + the one line on what changed
    const cards = kpis(kind, t, pt, hasPrev, f.day ? 1 : days, priceUp);
    const pc = hasPrev && pt.value ? Math.round((t.value - pt.value) / Math.abs(pt.value) * 100) : null;
    el.querySelector("#summary").innerHTML = `<div class="kpis kpis-hero">${cards.join("")}</div>${pc == null ? ""
      : `<div class="alert-line ${kind === "buys" || pc >= 0 ? "a-ok" : "a-warn"}">${icon(pc >= 0 ? "trade" : "alert", 20)}<span>${K.word} ${pc >= 0 ? "أعلى" : "أقل"} من الفترة السابقة (${fmtDate(prev.from)} – ${fmtDate(prev.to)}) بـ <b class="fnum">${NF.format(Math.abs(pc))}%</b> — ${money(t.value)} مقابل ${money(pt.value)}</span></div>`}`;

    // the active filters, each one removable
    const chips = [];
    if (f.day) chips.push(["day", `يوم ${fmtDate(f.day)}`]);
    if (f.store !== "") chips.push(["store", storeName(Number(f.store))]);
    if (f.cat !== "") chips.push(["cat", el.querySelector(`#t-cat option[value="${CSS.escape(f.cat)}"]`)?.textContent || "مجموعة"]);
    if (f.cls !== "") chips.push(["cls", f.cls === "0" ? "غير مصنّفة" : classById(Number(f.cls))?.name || "تصنيف"]);
    if (f.sup !== "") chips.push(["sup", f.sup === "none" ? "بلا مورد" : supplierName(Number(f.sup))]);
    if (f.user) chips.push(["user", f.user]);
    el.querySelector("#chips").innerHTML = chips.length ? chips.map(([k, l]) => `<button type="button" class="fchip" data-clear="${k}" aria-label="إزالة فلتر ${esc(l)}">${esc(l)} ${icon("x", 14)}</button>`).join("")
      + (chips.length > 1 ? `<button type="button" class="linklike" data-clear="all">مسح الكل</button>` : "") : "";

    // rows of this view
    let rows = rowsFor(kind, view, lines, data, rowOf, storeName);
    const q = normalize(p.get("q") || ""), words = q ? q.split(" ") : [];
    if (words.length) rows = rows.filter((r) => { const s = normalize(`${r.name ?? r.label} ${r.code ?? ""} ${r.barcode ?? ""} ${r.sub ?? ""}`); return words.every((w) => s.includes(w)); });
    const maxValue = Math.max(0, ...rows.map((r) => r.value));
    const cols = view === "items" ? itemColumns(kind, t) : groupColumns(kind, view, t, maxValue);
    const sort = cols.some((c) => c.key === p.get("sort")) ? p.get("sort") : DEFAULT_SORT[view];
    const dir = p.get("dir") || (DEFAULT_DIR[view] && sort === "label" ? DEFAULT_DIR[view] : sort === "name" || sort === "label" || sort === "group" || sort === "sup" ? "asc" : "desc");
    const val = cols.find((c) => c.key === sort).val;
    rows.sort((a, b) => {
      const x = val(a), y = val(b);
      if (x === y) return b.value - a.value;
      return (typeof x === "string" ? x.localeCompare(y, "ar") : x - y) * (dir === "asc" ? 1 : -1);
    });

    const storeTxt = f.store === "" ? "كل المخازن" : storeName(Number(f.store));
    el._export = { cols, rows, per, view };
    el.querySelector("#count").textContent = NF.format(rows.length);
    el.querySelector("#tbl-title").textContent = `${K.title} ${K.views[view][0]}`;
    el.querySelector(".printtitle").textContent = `${K.title} — ${K.views[view][0]} — ${storeTxt} — ${fmtDate(per.from)} إلى ${fmtDate(per.to)}${chips.length ? " — " + chips.map((c) => c[1]).join("، ") : ""}`;
    el.querySelector(".tablewrap").innerHTML = rows.length ? `<table class="sb-table sb-${view}"><thead><tr><th class="rank" aria-label="الترتيب">#</th>${cols.map((c) =>
        `<th data-key="${c.key}" class="${c.key === sort ? "sorted " + dir : ""}" aria-sort="${c.key === sort ? (dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="th-sort" aria-label="ترتيب حسب ${c.label}">${c.label}</button></th>`).join("")}</tr></thead>
      <tbody>${rows.map((r, i) => `<tr><td class="num rank">${i + 1}</td>${cols.map((c) => c.cell(r)).join("")}</tr>`).join("")}</tbody>
      <tfoot><tr><td class="rank"></td>${cols.map((c) => c.foot()).join("")}</tr></tfoot></table>`
      : `<div class="empty">${icon(kind === "sales" ? "chart" : "truck", 32)}لا توجد ${K.noun} في هذه الفترة${chips.length || words.length ? " تطابق الفلاتر" : ""}</div>`;
    el.querySelector("#note").innerHTML = [
      data.first_date && per.from < data.first_date ? `${icon("info", 16)} سجلات سبيدو تبدأ من ${fmtDate(data.first_date)} — ما قبله بلا بيانات.` : "",
      view === "bills" && (f.cat !== "" || f.cls !== "" || f.sup !== "") ? `${icon("info", 16)} قيمة الفاتورة هنا للمواد المطابقة للفلاتر فقط، لا لكامل الفاتورة.` : "",
      kind === "buys" ? `${icon("info", 16)} المورد هو المحفوظ لكل مادة في رَصيد — فواتير الشراء في سبيدو كلها باسم «عميل نقدي».` : "",
    ].filter(Boolean).map((s) => `<p>${s}</p>`).join("");

    el.querySelectorAll(".tablewrap th[data-key]").forEach((th) => th.querySelector(".th-sort").onclick = () => {
      const pp = params(); const k = th.dataset.key;
      pp.set("dir", k === sort ? (dir === "asc" ? "desc" : "asc") : (["name", "label", "group", "sup"].includes(k) ? "asc" : "desc"));
      pp.set("sort", k); setParams(pp);
      Promise.resolve(draw(el)).then(() => el.querySelector(`.tablewrap th[data-key="${k}"] .th-sort`)?.focus());
    });
    // a click on a row: an item or an invoice opens its lines; a day, group, class, seller or supplier narrows the report to it
    el.querySelector(".tablewrap").onclick = (e) => {
      const it = e.target.closest("[data-item]");
      if (it) { const code = Number(it.dataset.item); return openLines(kind, rowOf(code)?.name || `مادة ${code}`, `${fmtDate(per.from)} – ${fmtDate(per.to)}`, lines.filter((x) => x.code === code), rowOf, storeName, code); }
      const pk = e.target.closest("[data-pick]"); if (!pk) return;
      const k = pk.dataset.pick;
      if (view === "bills") { const bl = lines.filter((x) => x.bill === k); return openLines(kind, `فاتورة ${k.startsWith("R") ? "مرتجع " : ""}#${k.replace(/^R/, "")}`, `${fmtDate(bl[0].date)} · ${bl[0].user}`, bl, rowOf, storeName, null); }
      const to = { days: ["day", "items"], hours: null, users: ["user", "items"], groups: ["cat", "items"], classes: ["cls", "items"], suppliers: ["sup", "items"] }[view];
      if (to) set(el, to[0], k, { view: to[1], sort: null, dir: null, q: null });
    };
  }

  function set(el, k, v, also = {}) {
    const pp = params();
    if (v === "" || v == null) pp.delete(k); else pp.set(k, v);
    for (const [a, b] of Object.entries(also)) if (b == null) pp.delete(a); else pp.set(a, b);
    setParams(pp); draw(el);
  }

  function render(el) {
    const stores = state.data.stores;
    const cats = [...new Map((state.data.rows || []).map((r) => [String(r.category_code ?? "none"), r.category || "بلا مجموعة"]))].sort((a, b) => a[1].localeCompare(b[1], "ar"));
    el.innerHTML = `
      <header class="page-head">
        <div class="ph-text"><h1 class="ph-title">${K.title}</h1></div>
        <div class="ph-actions noprint">
          <button id="export">${icon("sheet", 18)}<span>تصدير Excel</span></button>
          <button id="print">${icon("printer", 18)}<span>طباعة</span></button>
          <button id="lockr" class="secondary" hidden>${icon("lock", 18)}<span>قفل التقرير</span></button>
        </div>
      </header>
      <div class="printtitle"></div>
      <section class="win trade-tools noprint" aria-label="خيارات التقرير">
        <div class="win-body">
          <div class="seg trade-modes" role="group" aria-label="طريقة العرض">${Object.entries(K.views).map(([k, [l, ic]]) =>
            `<button type="button" class="pill" data-view="${k}" aria-pressed="false">${icon(ic, 18)}<span>${l}</span></button>`).join("")}</div>
          <div class="trade-row sb-bar-row">
            <label class="sb-period">${icon("clock", 16)}<span class="sr">الفترة</span>
              <select id="t-preset" aria-label="الفترة">${Object.entries(PRESETS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}<option value="custom">من تاريخ إلى تاريخ…</option></select>
              <span class="sr" id="t-period-txt"></span></label>
            <div class="trade-dates" id="t-dates" hidden><label>من <input type="date" id="t-from"></label><label>إلى <input type="date" id="t-to"></label></div>
            <details class="dd sb-dd" id="t-filters">
              <summary id="t-fsum">${icon("filter", 16)}<span>الفلاتر</span><span class="f-n" id="t-fn" hidden></span></summary>
              <div class="dd-menu sb-menu" role="group" aria-label="الفلاتر">
                <label class="sb-f">المجموعة <select id="t-cat"><option value="">كل المجموعات</option>${cats.map(([c, n]) => `<option value="${esc(c)}">${esc(n)}</option>`).join("")}</select></label>
                <label class="sb-f" id="t-cls-l">التصنيف <select id="t-cls"></select></label>
                <label class="sb-f">المورد <select id="t-sup"><option value="">كل الموردين</option>${state.suppliers.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}<option value="none">بلا مورد</option></select></label>
                <label class="sb-f">المخزن <select id="t-store"><option value="">كل المخازن</option>${stores.map((s) => `<option value="${s.code}">${esc(s.name)}</option>`).join("")}</select></label>
                ${kind === "sales" ? `<label class="sb-f">المستخدم <select id="t-user"><option value="">كل المستخدمين</option></select></label>` : ""}
                <button type="button" class="link sb-fclear" id="t-fclear">مسح الفلاتر</button>
              </div>
            </details>
            <div class="fchips" id="chips"></div>
          </div>
        </div>
      </section>
      <div id="summary"></div>
      <section class="win rep">
        <div class="win-head"><h2 id="tbl-title">${K.title}</h2><span class="win-count" id="count">0</span></div>
        <div class="rep-search noprint"><span class="rs-ic">${icon("search", 20)}</span>
          <input class="search" id="q" type="search" aria-label="بحث في الجدول" placeholder="ابحث باسم المادة أو الباركود أو الرقم…" autocomplete="off"></div>
        <div class="tablewrap"><div class="empty">جارِ التحميل…</div></div>
      </section>
      <div class="sb-note" id="note"></div>`;
    el.querySelector(".trade-modes").onclick = (e) => { const b = e.target.closest("[data-view]"); if (b) set(el, "view", b.dataset.view === "items" ? "" : b.dataset.view, { sort: null, dir: null }); };
    el.querySelector("#t-preset").onchange = (e) => {
      const v = e.target.value;
      if (v === "custom") { const per = period(params()); set(el, "p", "custom", { from: per.from, to: per.to, day: null }); el.querySelector("#t-from").focus(); }
      else set(el, "p", v === "month" ? "" : v, { from: null, to: null, day: null });
    };
    // the filter list closes on a click outside it or on Escape, and keeps focus on its button
    const dd = el.querySelector("#t-filters");
    el.addEventListener("click", (e) => { if (dd.open && !dd.contains(e.target)) dd.open = false; });
    dd.addEventListener("keydown", (e) => { if (e.key === "Escape" && dd.open) { dd.open = false; dd.querySelector("summary").focus(); } });
    el.querySelector("#t-fclear").onclick = () => set(el, "store", null, { cat: null, cls: null, sup: null, user: null });
    const dates = () => {
      const a = el.querySelector("#t-from").value, b = el.querySelector("#t-to").value;
      if (a && b && a <= b) set(el, "p", "custom", { from: a, to: b, day: null });
    };
    el.querySelector("#t-from").onchange = dates; el.querySelector("#t-to").onchange = dates;
    for (const [id, k] of [["#t-store", "store"], ["#t-sup", "sup"], ["#t-cat", "cat"], ["#t-cls", "cls"], ["#t-user", "user"]])
      el.querySelector(id)?.addEventListener("change", (e) => set(el, k, e.target.value));
    el.querySelector("#chips").onclick = (e) => {
      const b = e.target.closest("[data-clear]"); if (!b) return;
      if (b.dataset.clear === "all") set(el, "day", null, { store: null, cat: null, cls: null, sup: null, user: null });
      else set(el, b.dataset.clear, null);
    };
    const q = el.querySelector("#q"); q.value = params().get("q") || "";
    let tm; q.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(() => set(el, "q", q.value.trim() ? q.value : ""), 150); });
    el.querySelector("#lockr").hidden = !(state.reportLock.set && state.reportLock.locked.includes("trade"));
    el.querySelector("#lockr").onclick = () => { lockReports(); cache.clear(); window.__renderRoute(); };
    el.querySelector("#print").onclick = () => window.print();
    el.querySelector("#export").onclick = () => {
      const { cols, rows, per, view } = el._export || {}; if (!cols) return;
      const extra = view === "items" ? (kind === "sales"
        ? [["الكلفة", (r) => r.cost], ["المرتجع", (r) => r.retQty], ["الفواتير", (r) => r.bills], ["الباركود", (r) => r.barcode]]
        : [["المرتجع", (r) => r.retQty], ["الفواتير", (r) => r.bills], ["السعر السابق", (r) => r.prev ?? ""], ["تاريخ آخر شراء", (r) => r.lastDate ?? ""], ["الباركود", (r) => r.barcode]]) : [];
      exportXlsx(`${K.title} - ${K.views[view][0]} - ${per.from} إلى ${per.to}`,
        ["الترتيب", ...(view === "items" ? ["رقم"] : []), ...cols.map((c) => c.label), ...extra.map((e) => e[0])],
        rows.map((r, i) => [i + 1, ...(view === "items" ? [r.code] : []), ...cols.map((c) => c.x(r)), ...extra.map((e) => e[1](r))]));
    };
    cache.clear();
    draw(el);
  }

  return {
    render,
    onData: (el) => { if (!needsReportPass(kind) && el.querySelector("#t-from")) { cache.clear(); draw(el, { fresh: true }); } },
    onParams: (el) => { if (el.querySelector("#t-from")) draw(el); },
    onClasses: (el) => { if (el.querySelector("#t-from")) draw(el); },
  };
}

export const sales = make("sales");
export const buys = make("buys");
