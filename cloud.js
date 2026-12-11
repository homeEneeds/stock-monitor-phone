// مراقب المخازن — phone copy. The same screens, fed from the snapshot the shop PC uploads to Supabase.
// Loaded before app.js: it answers the screens' /api/* requests from that snapshot. Read only.
(function () {
  const C = window.CLOUD || {};
  const SKEY = "sm_cloud_session";
  const READ_ONLY = "نسخة الهاتف للاطلاع فقط — التعديل من كمبيوتر المحل.";
  const NOT_HERE = "هذه الشاشة غير متاحة في نسخة الهاتف — افتحها من كمبيوتر المحل.";
  const realFetch = window.fetch.bind(window);
  let snap = null, snapAt = 0;
  // screens each phone user may open (set on the shop PC: الإعدادات -> مستخدمو الهاتف); the database enforces it too
  const ROUTES = { home: ["home", "store", "item"], shortage: ["shortage"], overview: ["overview"], items: ["items"], pricelist: ["pricelist"], soon: ["soon"], costs: ["costs"] };
  let allowed = null;   // list of report names, once loaded
  let opts = { show_filters: true, start_report: null };

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  // sessionStorage, not localStorage: leaving the page (closing the tab or the home-screen app) asks for the password again
  const store = window.sessionStorage;
  try { localStorage.removeItem(SKEY); } catch {}   // forget sign-ins kept by the older version
  const session = () => { try { return JSON.parse(store.getItem(SKEY) || "null"); } catch { return null; } };
  const saveSession = (s) => { try { store.setItem(SKEY, JSON.stringify(s)); } catch {} };
  const dropSession = () => { try { store.removeItem(SKEY); } catch {} };

  async function auth(grant, body) {
    const r = await realFetch(`${C.url}/auth/v1/token?grant_type=${grant}`, {
      method: "POST", headers: { apikey: C.anonKey, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status === 400 ? "البريد أو كلمة السر غير صحيحة" : "تعذر تسجيل الدخول");
    const d = await r.json();
    const s = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + (d.expires_in - 60) * 1000 };
    saveSession(s);
    return s;
  }
  async function token() {
    let s = session();
    if (!s) return null;
    if (Date.now() > s.expires_at) {
      try { s = await auth("refresh_token", { refresh_token: s.refresh_token }); } catch { dropSession(); return null; }
    }
    return s.access_token;
  }

  async function loadAccess() {
    const t = await token();
    if (!t) return null;
    let r = await realFetch(`${C.url}/rest/v1/phone_access?select=reports,show_filters,start_report`, { headers: { apikey: C.anonKey, Authorization: `Bearer ${t}` } });
    if (r.status === 400) r = await realFetch(`${C.url}/rest/v1/phone_access?select=reports`, { headers: { apikey: C.anonKey, Authorization: `Bearer ${t}` } });   // before the options were added
    if (!r.ok) return [];
    const rows = await r.json();
    allowed = rows[0]?.reports || [];
    opts = { show_filters: rows[0]?.show_filters !== false, start_report: rows[0]?.start_report || null };
    applyAccess();
    return allowed;
  }
  const routeOf = () => (location.hash.slice(2).split(/[/?]/)[0] || "home");
  function routeAllowed(route) {
    if (!allowed) return true;
    if (route === "item") return allowed.length > 0;
    return allowed.some((rep) => (ROUTES[rep] || []).includes(route));
  }
  function applyAccess() {
    let st = document.getElementById("cloud-access");
    if (!st) { st = document.createElement("style"); st.id = "cloud-access"; document.head.append(st); }
    const hidden = Object.keys(ROUTES).filter((rep) => !allowed.includes(rep));
    st.textContent = hidden.map((rep) => `a[data-route="${rep}"]`).join(",") + (hidden.length ? "{display:none!important}" : "")
      + (allowed.includes("shortage") ? "" : "#short-count,#short-count-m{display:none!important}")
      // filters switched off for this user: the report shows its full list with only the search box
      + (opts.show_filters ? "" : `.items-layout .filters,.availtabs,.periodbar,label.check:has(#low),#verdicts{display:none!important}
          .items-layout{grid-template-columns:minmax(0,1fr)!important}`);
    if (!allowed.length) {
      document.getElementById("view").innerHTML = `<div class="empty">لا توجد تقارير مسموحة لهذا المستخدم — اطلبها من صاحب المحل.</div>`;
      return;
    }
    // the first screen after signing in is the report chosen for this user on the shop PC
    const first = opts.start_report && allowed.includes(opts.start_report) ? opts.start_report : allowed[0];
    let started = false; try { started = store.getItem("sm_started") === "1"; store.setItem("sm_started", "1"); } catch {}
    if (!started && ["", "home"].includes(location.hash.slice(2).split(/[/?]/)[0]) && first !== "home") location.hash = "#/" + first;
    else if (!routeAllowed(routeOf())) location.hash = "#/" + first;
  }
  window.addEventListener("hashchange", () => { if (allowed && !routeAllowed(routeOf())) location.hash = "#/" + ((opts.start_report && allowed.includes(opts.start_report)) ? opts.start_report : (allowed[0] || "home")); });

  async function loadSnapshot(force) {
    if (!force && snap && Date.now() - snapAt < 20000) return snap;
    const t = await token();
    if (!t) { showLogin(); throw new Error("سجّل الدخول أولاً"); }
    const r = await realFetch(`${C.url}/rest/v1/snapshot?select=key,payload,updated_at`, { headers: { apikey: C.anonKey, Authorization: `Bearer ${t}` } });
    if (r.status === 401) { dropSession(); showLogin(); throw new Error("انتهت الجلسة — سجّل الدخول من جديد"); }
    if (!r.ok) throw new Error("تعذر الوصول إلى البيانات");
    snap = Object.fromEntries((await r.json()).map((x) => [x.key, { data: x.payload, at: x.updated_at }]));
    snapAt = Date.now();
    showFreshness();
    return snap;
  }

  window.fetch = async function (input, init = {}) {
    const url = typeof input === "string" ? input : input.url;
    const path = url.startsWith("/api/") ? url : null;
    if (!path) return realFetch(input, init);
    const method = (init.method || "GET").toUpperCase();
    if (method !== "GET") return json(403, { detail: READ_ONLY });
    const route = path.split("?")[0];
    let s;
    try { s = await loadSnapshot(route === "/api/marker"); } catch (e) { return json(503, { detail: e.message }); }
    const get = (k) => s[k]?.data;
    switch (route) {
      case "/api/marker": return json(200, { marker: (s.items?.at || "") + (s.shortage?.at || ""), db_ok: !!s.items });
      case "/api/items": return s.items ? json(200, get("items")) : json(503, { detail: "لم تصل بيانات من كمبيوتر المحل بعد" });
      case "/api/shortage": return json(200, get("shortage") || []);
      case "/api/suppliers": return json(200, get("suppliers") || []);
      case "/api/item-suppliers": return json(200, get("item_suppliers") || []);
      case "/api/costs": return json(200, get("prices") || []);
      case "/api/settings": return json(200, get("items")?.settings || {});
      case "/api/report-lock": return json(200, { set: false, locked: [] });   // the sign-in protects the whole copy
      case "/api/filters": return json(200, []);
      case "/api/pin": return json(200, { set: false });
      default: return json(503, { detail: NOT_HERE });
    }
  };

  // ---------- sign-in screen ----------
  function showLogin() {
    if (document.getElementById("cloud-login")) return;
    const box = document.createElement("div");
    box.id = "cloud-login";
    box.innerHTML = `<form class="win lockbox" style="margin:12vh auto;max-width:360px">
        <div class="win-head"><h2>مراقب المخازن — الهاتف</h2></div>
        <div class="win-body" style="display:flex;flex-direction:column;gap:12px">
          <div class="f"><label for="cl-email">اسم المستخدم</label><input id="cl-email" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" dir="ltr" required></div>
          <div class="f"><label for="cl-pass">كلمة السر</label><input id="cl-pass" type="password" autocomplete="current-password" required></div>
          <button class="primary" type="submit">دخول</button>
          <div id="cl-msg" class="neg" role="alert"></div>
        </div></form>`;
    box.style.cssText = "position:fixed;inset:0;z-index:100;background:var(--paper,#efe9df);overflow:auto;padding:16px";
    document.body.append(box);
    box.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const name = box.querySelector("#cl-email").value.trim().toLowerCase();
      try { await auth("password", { email: name.includes("@") ? name : `${name}@stock-monitor.local`, password: box.querySelector("#cl-pass").value }); location.reload(); }
      catch (err) { box.querySelector("#cl-msg").textContent = err.message; }
    };
    box.querySelector("#cl-email").focus();
  }

  // ---------- how fresh the copy is ----------
  function showFreshness() {
    let bar = document.getElementById("cloud-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "cloud-bar";
      bar.setAttribute("role", "status");
      bar.style.cssText = "font-size:13px;font-weight:600;padding:6px 12px;background:var(--ink,#2a2119);color:var(--on-ink,#f3ece1);display:flex;gap:10px;align-items:center;justify-content:space-between";
      document.getElementById("view")?.before(bar);
    }
    bar.innerHTML = `<span id="cloud-age" style="min-width:0;flex:1;text-align:start"></span><button type="button" id="cloud-out" style="min-height:32px;padding:0 10px;font-size:12px;box-shadow:none">خروج</button>`;
    bar.querySelector("#cloud-out").onclick = () => window.__cloudLogout();
    bar = bar.querySelector("#cloud-age");
    const at = snap?.meta?.at || snap?.items?.at;
    if (!at) { bar.textContent = "لم تصل بيانات من كمبيوتر المحل بعد"; return; }
    const min = Math.round((Date.now() - new Date(at).getTime()) / 60000);
    const ago = min < 1 ? "أقل من دقيقة" : min < 60 ? `${min} دقيقة` : min < 1440 ? `${Math.round(min / 60)} ساعة` : `${Math.round(min / 1440)} يوم`;
    bar.textContent = `نسخة الهاتف للاطلاع — آخر اتصال من كمبيوتر المحل قبل ${ago}${min > 15 ? " (قد يكون الكمبيوتر مطفأً)" : ""}`;
  }
  setInterval(() => snap && showFreshness(), 30000);
  if (session()) loadAccess().catch(() => {});

  // screens that need the shop PC directly are hidden here
  const st = document.createElement("style");
  st.textContent = `a[data-route="moves"],a[data-route="trade"],a[data-route="check"],a[data-route="settings"]{display:none!important}
    #refresh{display:none!important}
    .addbtn,#clear,.shortlist .rm,#sugg,.supcell .supsel{display:none!important}
    .supcell .printonly{display:inline!important}
    .shortlist input,.shortlist select{pointer-events:none;box-shadow:none}
    /* the sale price: the number people ask about first, so it is big and on its own tape-orange label */
    .it .meta2 .sale{display:flex;width:fit-content;align-items:baseline;gap:6px;margin:6px 0 2px;padding:3px 10px;background:var(--lime);color:var(--ink);font-size:16px;font-weight:700}
    .it .meta2 .sale b{font-size:22px;color:var(--ink)}
    .it .meta2 .sale.none{background:transparent;font-size:13px;padding:0;margin:0}
    .it .meta2 .sale.none b{font-size:13px}
    .shortlist .sale{display:inline-flex;align-items:baseline;gap:4px;padding:1px 8px;background:var(--lime);color:var(--ink);font-weight:700}
    .shortlist .sale b{font-size:18px;color:var(--ink)}
    td.sale-cell{font-size:18px!important;font-weight:700!important;color:var(--ink)}
    .kpi-sale{background:var(--lime)!important;border-color:var(--ink)!important}
    .kpi-sale .kpi-l,.kpi-sale .kpi-s{color:var(--ink)!important}
    .kpi-sale .kpi-n{font-size:36px!important;color:var(--ink)!important}`;
  document.head.append(st);
  window.__cloudLogout = () => { dropSession(); try { store.removeItem("sm_started"); } catch {} location.hash = ""; location.reload(); };
})();
