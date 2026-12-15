// مراقب المخازن — phone copy. The same screens, fed from the snapshot the shop PC uploads to Supabase.
// Loaded before app.js: it answers the screens' /api/* requests from that snapshot. Read only.
(function () {
  const C = window.CLOUD || {};
  // installable as an app (home-screen icon, full screen, opens without a connection): register the offline file at once
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  const SKEY = "sm_cloud_session";
  const READ_ONLY = "نسخة الهاتف للاطلاع فقط — التعديل من كمبيوتر المحل.";
  const NOT_HERE = "هذه الشاشة غير متاحة في نسخة الهاتف — افتحها من كمبيوتر المحل.";
  const realFetch = window.fetch.bind(window);
  let snap = null, snapAt = 0;
  // screens each phone user may open (set on the shop PC: الإعدادات -> مستخدمو الهاتف); the database enforces it too
  const ROUTES = { home: ["home", "store", "item"], shortage: ["shortage"], overview: ["overview"], items: ["items", "soon"], pricelist: ["pricelist"], costs: ["costs"], users: ["users"] };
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
    const r = await realFetch(`${C.url}/rest/v1/phone_access?select=*`, { headers: { apikey: C.anonKey, Authorization: `Bearer ${t}` } });
    if (!r.ok) return [];
    const rows = await r.json();
    if (rows[0]?.devices === "pc") {   // this account may sign in on the shop PC only
      dropSession(); showLogin("هذا الحساب مسموح له بالدخول من الحاسوب فقط");
      return [];
    }
    allowed = (rows[0]?.reports || []).filter((rep) => ROUTES[rep] || rep === "soon");   // PC-only reports are not on the phone
    startUsage();
    opts = { show_filters: rows[0]?.show_filters !== false, start_report: rows[0]?.start_report || null };
    if (allowed.includes("soon") && !allowed.includes("items")) allowed.push("items");   // «قريبة النفاد» is now inside «كل المواد»
    if (opts.start_report === "soon") opts.start_report = "items";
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
    pinFirst(first);
    let started = false; try { started = store.getItem("sm_started") === "1"; store.setItem("sm_started", "1"); } catch {}
    if (!started && ["", "home"].includes(location.hash.slice(2).split(/[/?]/)[0]) && first !== "home") location.hash = "#/" + first;
    else if (!routeAllowed(routeOf())) location.hash = "#/" + first;
  }
  // put the user's main report in the first place of the bottom bar and of the side menu
  function pinFirst(rep) {
    const bar = document.getElementById("bottombar"), tabs = document.getElementById("tabs");
    const inBar = bar?.querySelector(`a[data-route="${rep}"]`);
    const fromSheet = document.querySelector(`#more-sheet a[data-route="${rep}"]`);
    const link = inBar || fromSheet;
    if (bar && link) bar.prepend(link);
    const railLink = tabs?.querySelector(`a[data-route="${rep}"]`);
    if (railLink) tabs.prepend(railLink);
  }
  // usage log: one call a minute while the page is on screen (the shop PC shows it in «المستخدمون»)
  let usageTimer = null;
  function startUsage() {
    if (usageTimer) return;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const t = await token();
      if (t) realFetch(`${C.url}/rest/v1/rpc/touch_usage`, { method: "POST", headers: { apikey: C.anonKey, Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
    };
    tick(); usageTimer = setInterval(tick, 60000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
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
    const route = path.split("?")[0];
    if (route === "/api/auth/me") return json(200, { required: false, user: null, cloud: true });   // the phone has its own sign-in
    if (route === "/api/auth/ping") return json(200, { ok: true });
    if (method !== "GET") return json(403, { detail: READ_ONLY });
    let s;
    try { s = await loadSnapshot(route === "/api/marker"); } catch (e) { return json(503, { detail: e.message }); }
    const get = (k) => s[k]?.data;
    switch (route) {
      case "/api/marker": return json(200, { marker: (s.items?.at || "") + (s.shortage?.at || ""), db_ok: !!s.items });
      case "/api/items": return s.items ? json(200, get("items")) : json(503, { detail: "لم تصل بيانات من كمبيوتر المحل بعد" });
      case "/api/shortage": return json(200, get("shortage") || []);
      case "/api/suppliers": return json(200, get("suppliers") || []);
      case "/api/item-suppliers": return json(200, get("item_suppliers") || []);
      case "/api/classes": return json(200, get("classes") || { classes: [], items: [] });
      case "/api/costs": return json(200, get("prices") || []);
      case "/api/usage": {   // the snapshot holds 90 days; the screen asks for 7, 30 or 90
        const u = get("usage");
        if (!u) return json(503, { detail: "لم يصل سجل المستخدمين من كمبيوتر المحل بعد" });
        const days = Number(new URLSearchParams(path.split("?")[1] || "").get("days")) || 30;
        const d = new Date(Date.now() - (days - 1) * 86400000);
        const since = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        return json(200, { ...u, days, rows: u.rows.filter((r) => r.day >= since) });
      }
      case "/api/settings": return json(200, get("items")?.settings || {});
      case "/api/report-lock": return json(200, { set: false, locked: [] });   // the sign-in protects the whole copy
      case "/api/filters": return json(200, []);
      case "/api/pin": return json(200, { set: false });
      default: return json(503, { detail: NOT_HERE });
    }
  };

  // ---------- sign-in screen ----------
  function showLogin(note) {
    if (document.getElementById("cloud-login")) return;
    const box = document.createElement("div");
    box.id = "cloud-login";
    box.innerHTML = `<form class="win lockbox" style="margin:12vh auto;max-width:360px">
        <div class="win-head"><h2>رَصيد — تسجيل الدخول</h2></div>
        <div class="win-body" style="display:flex;flex-direction:column;gap:12px">
          <div class="login-logo"><img src="logo.svg" width="64" height="64" alt=""><b>رَصيد</b><span>مخزونك لحظة بلحظة</span></div>
          <div class="f"><label for="cl-email">اسم المستخدم</label><input id="cl-email" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" dir="ltr" required></div>
          <div class="f"><label for="cl-pass">كلمة السر</label><input id="cl-pass" type="password" autocomplete="current-password" required></div>
          <button class="primary" type="submit">دخول</button>
          <div id="cl-msg" class="neg" role="alert">${note || ""}</div>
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

  // ---------- sign-out (in the top bar, where the PC version has its refresh button) ----------
  function showFreshness() {
    if (document.getElementById("cloud-out")) return;
    const ref = document.getElementById("refresh");
    if (!ref) return;
    const b = document.createElement("button");
    b.type = "button"; b.id = "cloud-out"; b.textContent = "خروج";
    b.onclick = () => window.__cloudLogout();
    ref.after(b);
  }
  if (session()) loadAccess().catch(() => {});

  // screens that need the shop PC directly are hidden here
  const st = document.createElement("style");
  st.textContent = `a[data-route="moves"],a[data-route="trade"],a[data-route="sales"],a[data-route="buys"],a[data-route="check"],a[data-route="settings"],#who,#u-export{display:none!important}
    .rp-tiles li:has(> a[data-route="moves"]),.rp-tiles li:has(> a[data-route="sales"]),.rp-tiles li:has(> a[data-route="buys"]),.rp-tiles li:has(> a[data-route="check"]){display:none!important}
    .rp-group:not(:has(a:not([data-route="moves"]):not([data-route="sales"]):not([data-route="buys"]):not([data-route="check"])))){display:none!important}
    #refresh{display:none!important}
    .addbtn,#clear,.shortlist .rm,#sugg,.supcell .supsel{display:none!important}
    .supcell .printonly{display:inline!important}
    .shortlist input,.shortlist select{pointer-events:none;box-shadow:none}
    #cloud-out{min-height:36px;padding:0 14px;font-size:13px;font-weight:700;box-shadow:none;background:transparent;color:var(--on-ink);border:2px solid var(--on-ink-muted)}
    #cloud-out:active{transform:none}
    /* the sale price: the number people ask about first, so it is big and on its own tape-orange label */
    .it .meta2 .sale{display:flex;width:fit-content;align-items:baseline;gap:6px;margin:6px 0 2px;padding:3px 10px;background:var(--lime);color:var(--on-lime);font-size:16px;font-weight:700}
    .it .meta2 .sale b{font-size:22px;color:var(--on-lime)}
    .it .meta2 .sale.none{background:transparent;font-size:13px;padding:0;margin:0}
    .it .meta2 .sale.none b{font-size:13px}
    .shortlist .sale{display:inline-flex;align-items:baseline;gap:4px;padding:1px 8px;background:var(--lime);color:var(--on-lime);font-weight:700}
    .shortlist .sale b{font-size:18px;color:var(--on-lime)}
    td.sale-cell{font-size:18px!important;font-weight:700!important;color:var(--ink)}
    .kpi-sale{background:var(--lime)!important;border-color:var(--frame)!important}
    .kpi-sale .kpi-l,.kpi-sale .kpi-s{color:var(--on-lime)!important}
    .kpi-sale .kpi-n{font-size:36px!important;color:var(--on-lime)!important}`;
  document.head.append(st);
  window.__cloudLogout = () => { dropSession(); try { store.removeItem("sm_started"); } catch {} location.hash = ""; location.reload(); };
})();
