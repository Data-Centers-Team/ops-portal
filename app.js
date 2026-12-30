/* Data Center operations portal — single page app (static hosting + Supabase). The organisation name is stored in the database (settings.brand) and only shown after sign-in. */
const BRAND = () => (S.settings && S.settings.brand) || "Data Centers";
"use strict";
const sb = supabase.createClient(CFG.url, CFG.key, {
  auth: { persistSession: true, storage: window.sessionStorage, autoRefreshToken: true }
});
const TZ = "Africa/Cairo";
const S = { user: null, me: null, sites: [], settings: {}, site: "", people: [] };
const SEV = ["critical", "high", "medium", "low"];
const KINDS = ["server", "storage", "network", "security", "patch", "pdu", "blank", "other"];

/* ---------------- helpers ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dayStr = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDT = t => t ? new Date(t).toLocaleString("en-GB", { timeZone: TZ, day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
const fmtT = t => t ? new Date(t).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : "";
const fmtD = t => t ? new Date(t).toLocaleDateString("en-GB", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" }) : "";
const age = t => { const m = (Date.now() - new Date(t)) / 60000; return m < 60 ? Math.round(m) + " min" : m < 2880 ? Math.round(m / 60) + " h" : Math.round(m / 1440) + " d"; };
const num = v => v === "" || v === null || v === undefined || isNaN(+v) ? null : +v;
const siteName = id => (S.sites.find(s => s.id === id) || {}).name || id || "All sites";
const canEdit = () => S.me && ["admin", "operator"].includes(S.me.role);
const isAdmin = () => S.me && S.me.role === "admin";
const personName = id => (S.people.find(p => p.id === id) || {}).full_name || "";

function toast(msg, bad) {
  const d = document.createElement("div"); d.textContent = msg; if (bad) d.className = "bad";
  $("#toast").appendChild(d); setTimeout(() => d.remove(), bad ? 6000 : 3000);
}
function niceErr(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  if (/row-level security|permission denied/i.test(m)) return "You don't have permission to do that.";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "No connection — check the network and try again.";
  if (/JWT|expired/i.test(m)) return "Your session ended. Please sign in again.";
  return m;
}
async function q(p) {
  const { data, error } = await p;
  if (error) { toast(niceErr(error), true); throw error; }
  return data;
}
function modal(html, wide) {
  closeModal();
  const m = document.createElement("div"); m.className = "modal"; m.id = "modal";
  m.innerHTML = `<div class="box ${wide ? "wide" : ""}"><button class="x" data-close>×</button>${html}</div>`;
  m.addEventListener("click", e => { if (e.target === m || e.target.hasAttribute("data-close")) closeModal(); });
  document.body.appendChild(m); return m;
}
function closeModal() { const m = $("#modal"); if (m) m.remove(); }
function sevBadge(s) { return `<span class="badge b-${s}">${esc(s)}</span>`; }
function statusBadge(s) { return `<span class="badge b-${s}">${esc(s.replace("_", " "))}</span>`; }
function siteOptions(sel, withAll) {
  return (withAll ? `<option value="">All sites</option>` : "") +
    S.sites.filter(s => s.active).map(s => `<option value="${esc(s.id)}" ${s.id === sel ? "selected" : ""}>${esc(s.id)} — ${esc(s.name)}</option>`).join("");
}
function needSite(title) {
  if (S.site) return false;
  $("#view").innerHTML = `<h1>${esc(title)}</h1><div class="card">Choose a site from the menu at the top first.
    <div class="row" style="margin-top:12px">${S.sites.filter(s => s.active).map(s => `<button class="btn" data-site="${esc(s.id)}">${esc(s.id)} — ${esc(s.name)}</button>`).join("")}</div></div>`;
  $$("[data-site]").forEach(b => b.onclick = () => setSite(b.dataset.site));
  return true;
}
function csvDownload(name, rows) {
  if (!rows.length) return toast("Nothing to export");
  const cols = Object.keys(rows[0]);
  const csv = [cols.join(",")].concat(rows.map(r => cols.map(c => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(","))).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function printHTML(html) { $("#print").innerHTML = html; setTimeout(() => window.print(), 300); }

function askText(q_en, q_ar, val) {
  return new Promise(res => {
    const m = modal(`<h2 style="margin-top:0">${esc(q_en)}</h2>${q_ar ? `<div class="ar" style="margin-bottom:10px">${esc(q_ar)}</div>` : ""}
      <form id="atf"><input type="text" id="atv" required value="${esc(val || "")}" style="width:100%" placeholder="e.g. Fan 4">
      <div class="row" style="margin-top:12px"><button type="button" class="btn" id="atx">Cancel</button><div class="grow"></div><button class="btn pri">Save</button></div></form>`);
    setTimeout(() => $("#atv", m).focus(), 50);
    $("#atx", m).onclick = () => { closeModal(); res(null); };
    $("#atf", m).onsubmit = e => { e.preventDefault(); const v = $("#atv", m).value.trim(); closeModal(); res(v || null); };
  });
}
/* ---------------- photos ---------------- */
// Same rules as the original Daily Checklist: low resolution, camera only, at most 3 per item.
const PHOTO_MAX_EDGE = 480, PHOTO_QUALITY = 0.5, PHOTO_MAX_PER_ITEM = 3, PHOTO_MAX_AGE_MIN = 3;
function exifTakenAt(buf) {
  try {
    const v = new DataView(buf);
    if (v.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off + 4 < v.byteLength) {
      const marker = v.getUint16(off), len = v.getUint16(off + 2);
      if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) {
        const tiff = off + 10, le = v.getUint16(tiff) === 0x4949;
        const u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
        const readStr = (o, n) => { let t = ""; for (let i = 0; i < n; i++) { const c = v.getUint8(o + i); if (!c) break; t += String.fromCharCode(c); } return t; };
        const findTag = (ifd, tag) => { const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return e; } return null; };
        const ifd0 = tiff + u32(tiff + 4);
        let str = null;
        const exifPtr = findTag(ifd0, 0x8769);
        if (exifPtr) { const e = findTag(tiff + u32(exifPtr + 8), 0x9003); if (e) str = readStr(tiff + u32(e + 8), 19); }
        if (!str) { const e = findTag(ifd0, 0x0132); if (e) str = readStr(tiff + u32(e + 8), 19); }
        const m = str && str.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
        return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
      }
      if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA) break;
      off += 2 + len;
    }
  } catch (e) {}
  return null;
}
async function isFreshCameraShot(file) {
  const limit = PHOTO_MAX_AGE_MIN * 60 * 1000, now = Date.now();
  let taken = null;
  try { taken = exifTakenAt(await file.slice(0, 256 * 1024).arrayBuffer()); } catch (e) {}
  if (taken) return Math.abs(now - taken.getTime()) <= limit;
  return !!file.lastModified && Math.abs(now - file.lastModified) <= limit;
}
async function shrinkPhoto(file, label, opt) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    let max = (opt && opt.max) || 1024, qual = (opt && opt.qual) || 0.6, out = "";
    for (let tries = 0; tries < 5; tries++) {
      const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0, w, h);
      const stamp = `${fmtDT(new Date())}  ${label || ""}`.trim();
      const fs = Math.max(12, Math.round(w / 42));
      g.font = `600 ${fs}px Arial`; const tw = g.measureText(stamp).width;
      g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(0, h - fs * 1.7, tw + fs, fs * 1.7);
      g.fillStyle = "#fff"; g.fillText(stamp, fs / 2, h - fs * 0.5);
      out = c.toDataURL("image/jpeg", qual);
      if (out.length < 350000) break;
      max = Math.round(max * 0.8); qual = Math.max(0.4, qual - 0.08);
    }
    return out;
  } finally { URL.revokeObjectURL(url); }
}
async function savePhoto(file, kind, label, opt) {
  const data = await shrinkPhoto(file, label, opt);
  const row = await q(sb.from("photos").insert({ kind, data }).select("id").single());
  return { id: row.id, data };
}
const photoCache = {};
async function loadPhotos(ids) {
  ids = [...new Set(ids.filter(Boolean))].filter(id => !(id in photoCache));
  for (let i = 0; i < ids.length; i += 40) {
    const rows = await q(sb.from("photos").select("id,data").in("id", ids.slice(i, i + 40)));
    rows.forEach(r => photoCache[r.id] = r.data);
  }
}
function showImg(src) {
  if (!src) return;
  const d = document.createElement("div"); d.className = "imgv"; d.innerHTML = `<img src="${src}" alt="">`;
  d.onclick = () => d.remove(); document.body.appendChild(d);
}
function camButton(attr) {
  return `<label class="cam" title="Take photo">📷<input type="file" accept="image/*" capture="environment" ${attr}></label>`;
}

/* ---------------- personal PIN ---------------- */
// Each person has a 6-digit PIN, different from everybody else's. It is asked to start a
// checklist, to sign it, and for the engineer to concur. The database checks it; the page never sees it.
function pinPrompt(title, sub) {
  return new Promise(done => {
    const m = modal(`<h2>${title}</h2>${sub ? `<div class="small muted" style="margin-bottom:10px">${sub}</div>` : ""}
      <form id="pinf"><input type="password" id="pin1" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code"
        placeholder="PIN — 6 digits / الرقم السري" style="width:100%;font-size:22px;letter-spacing:6px;text-align:center" required>
      <div class="row" style="margin-top:12px"><button class="btn pri">OK / تأكيد</button><button type="button" class="btn" data-close>Cancel / إلغاء</button></div></form>`);
    let sent = false;
    const obs = new MutationObserver(() => { if (!document.body.contains(m)) { obs.disconnect(); if (!sent) done(null); } });
    obs.observe(document.body, { childList: true });
    setTimeout(() => $("#pin1", m).focus(), 60);
    $("#pinf", m).onsubmit = e => {
      e.preventDefault();
      const v = $("#pin1", m).value.trim();
      if (!/^\d{6}$/.test(v)) return toast("The PIN is 6 digits / الرقم السري 6 أرقام", true);
      sent = true; closeModal(); done(v);
    };
  });
}
function pinView(hasPin) {
  const m = modal(`<h2>${hasPin ? "Change my PIN" : "Set my PIN"}<span class="ar">${hasPin ? "تغيير الرقم السري" : "إنشاء الرقم السري"}</span></h2>
    <div class="small muted" style="margin-bottom:10px">Your PIN confirms it is really you when you start or sign a checklist, or concur as engineer. 6 digits, not shared with anyone, and different from everyone else's PIN.
      <span class="ar">الرقم السري يثبت أنك أنت عند بدء القائمة أو توقيعها أو اعتمادها كمهندس. 6 أرقام، لا تشاركه مع أحد، ويجب أن يختلف عن أرقام الزملاء.</span></div>
    <form id="spf">${hasPin ? `<label class="f">Current PIN / الرقم الحالي<input type="password" id="sp0" inputmode="numeric" maxlength="6" required></label>` : ""}
      <label class="f">New PIN / الرقم الجديد<input type="password" id="sp1" inputmode="numeric" maxlength="6" required></label>
      <label class="f">Repeat new PIN / أعد كتابة الرقم الجديد<input type="password" id="sp2" inputmode="numeric" maxlength="6" required></label>
      <button class="btn pri">Save PIN / حفظ</button></form>`);
  $("#spf", m).onsubmit = async e => {
    e.preventDefault();
    const a = $("#sp1", m).value.trim(), b = $("#sp2", m).value.trim();
    if (!/^\d{6}$/.test(a)) return toast("The PIN must be 6 digits / الرقم السري 6 أرقام", true);
    if (a !== b) return toast("The two PINs are not the same / الرقمان غير متطابقين", true);
    const r = await q(sb.rpc("set_my_pin", { p_old: hasPin ? $("#sp0", m).value.trim() : null, p_new: a }));
    if (!r.ok) return toast(r.error, true);
    S.hasPin = true; closeModal(); toast("PIN saved / تم حفظ الرقم السري");
  };
}
async function adminPin(what) {
  if (!S.hasPin) { pinView(false); toast("Set your own PIN first — adding and removing people needs the admin's PIN.", true); return null; }
  return pinPrompt("Admin PIN", `${what} needs your personal PIN. / ${"هذه العملية تحتاج رقمك السري."}`);
}
const needsPin = () => S.me && (["technician", "engineer"].includes(S.me.job || "") || S.me.role === "admin");

/* ---------------- idle sign-out ---------------- */
let idleT = 0;
function bumpIdle() {
  clearTimeout(idleT);
  if (!S.user) return;
  idleT = setTimeout(async () => { await sb.auth.signOut(); toast("Signed out after inactivity"); }, (S.settings.idle_minutes || 15) * 60000);
}
["click", "keydown", "touchstart", "scroll"].forEach(ev => addEventListener(ev, bumpIdle, { passive: true }));

/* ---------------- auth ---------------- */
// WhatsApp number -> international digits (same rule as public.norm_phone in the database)
function normPhone(v) {
  const d = String(v || "").replace(/\D/g, "");
  if (/^01[0125]\d{8}$/.test(d)) return "2" + d;
  if (/^00[1-9]\d{8,13}$/.test(d)) return d.slice(2);
  if (/^[1-9]\d{9,14}$/.test(d)) return d;
  return null;
}
const loginOf = ph => ph + "@ops-portal.app";
const showPhone = ph => !ph ? "" : /^20\d{10}$/.test(ph) ? "0" + ph.slice(2) : "+" + ph;
function loginView(msg) {
  $("#root").innerHTML = `<div class="card login">
    <h1>Operations Portal</h1><div class="sub">Authorised staff only</div>
    ${msg ? `<div class="badge b-bad" style="margin-bottom:12px;white-space:normal">${esc(msg)}</div>` : ""}
    <form id="lf"><input type="tel" id="le" placeholder="WhatsApp number (e.g. 01012345678)" autocomplete="username" inputmode="tel" required>
    <input type="password" id="lp" placeholder="Password" autocomplete="current-password" required>
    <button class="btn pri" style="width:100%;justify-content:center">Sign in</button></form>
    <div class="lock">🔒 Accounts are created by the Data Center admin. Sessions end when the browser closes and after inactivity.
    Every change is recorded in the audit log.</div></div>`;
  $("#lf").onsubmit = async e => {
    e.preventDefault();
    const ph = normPhone($("#le").value);
    if (!ph) return toast("Enter your WhatsApp number, e.g. 01012345678 (or with the country code outside Egypt).", true);
    const b = $("#lf button"); b.disabled = true; b.textContent = "Signing in…";
    const { error } = await sb.auth.signInWithPassword({ email: loginOf(ph), password: $("#lp").value });
    if (error) {
      b.disabled = false; b.textContent = "Sign in";
      toast(/Invalid/i.test(error.message) ? "Wrong number or password" : /banned/i.test(error.message) ? "This account is switched off — contact the Data Center admin." : niceErr(error), true);
    }
  };
}
async function boot(session) {
  S.user = session ? session.user : null;
  if (!S.user) { S.me = null; return loginView(); }
  const me = await sb.from("profiles").select("*").eq("id", S.user.id).maybeSingle();
  if (me.error) return loginView(niceErr(me.error));
  S.me = me.data;
  if (!S.me || !S.me.active) {
    $("#root").innerHTML = `<div class="card login"><h1>Waiting for activation</h1>
      <p class="muted">Your account exists but it is switched off. Contact the Data Center admin.</p>
      <button class="btn" id="lo">Sign out</button></div>`;
    $("#lo").onclick = () => sb.auth.signOut(); return;
  }
  if (S.me.must_change_pw) return passwordView(true);
  const [sites, settings, people] = await Promise.all([
    q(sb.from("sites").select("*").order("sort")),
    q(sb.from("settings").select("*").eq("id", 1).maybeSingle()),
    q(sb.from("profiles").select("id,full_name,role,is_dc,active,site,phone,cm_role,job").order("full_name"))
  ]);
  S.sites = sites; S.settings = settings || {}; S.people = people; document.title = BRAND();
  S.hasPin = await sb.rpc("my_pin_status").then(r => !!r.data, () => false);
  const saved = localStorage.getItem("dc_site");
  S.site = saved !== null && (saved === "" || sites.some(s => s.id === saved)) ? saved : (S.me.site || (sites[0] || {}).id || "");
  shell(); bumpIdle(); route();
}
function passwordView(first) {
  const html = `<h1>${first ? "Choose your password" : "Change password"}</h1>
    <div class="sub">${first ? "You signed in with a temporary password. Choose your own to continue." : ""}</div>
    <form id="pwf"><input type="password" id="p1" placeholder="New password (at least 8 characters)" autocomplete="new-password" minlength="8" required>
    <input type="password" id="p2" placeholder="Repeat new password" autocomplete="new-password" minlength="8" required>
    <button class="btn pri" style="width:100%;justify-content:center">Save password</button></form>
    ${first ? `<button class="btn sm" id="lo" style="margin-top:10px">Sign out</button>` : ""}`;
  let box;
  if (first) { $("#root").innerHTML = `<div class="card login">${html}</div>`; box = $("#root"); const lo = $("#lo"); lo.onclick = () => sb.auth.signOut(); }
  else box = modal(html);
  $("#pwf", box).onsubmit = async e => {
    e.preventDefault();
    const a = $("#p1", box).value, b = $("#p2", box).value;
    if (a.length < 8) return toast("At least 8 characters.", true);
    if (a !== b) return toast("The two passwords are not the same.", true);
    const btn = $("#pwf button", box); btn.disabled = true;
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) { btn.disabled = false; return toast(/different|same/i.test(error.message) ? "Choose a password different from the temporary one." : niceErr(error), true); }
    await q(sb.rpc("password_changed"));
    toast("Password saved");
    if (first) boot((await sb.auth.getSession()).data.session); else closeModal();
  };
}
let lastUid;
sb.auth.onAuthStateChange((ev, session) => {
  const uid = session ? session.user.id : null;
  if (uid === lastUid && ev !== "SIGNED_OUT") return;   // token refresh: keep the page as it is
  lastUid = uid; setTimeout(() => boot(session), 0);
});

/* ---------------- shell & routing ---------------- */
const NAV = [["home", "Home"], ["check", "Checklist"], ["mfa", "MFA log"], ["racks", "Racks"], ["issues", "Issues"], ["changes", "Changes"], ["kpi", "KPIs"], ["admin", "Admin"]];
function shell() {
  $("#root").innerHTML = `<header><div class="hbar">
      <div class="brand">${esc(BRAND())}<small>OPERATIONS PORTAL</small></div>
      <select id="siteSel" aria-label="Site">${siteOptions(S.site, true)}</select>
      <div class="grow"></div>
      <div class="who">${esc(S.me.full_name || showPhone(S.me.phone))}<br><span style="opacity:.7">${esc(S.me.role)}</span></div>
      <button class="hbtn" id="mypin" title="My PIN / الرقم السري">🔢 PIN</button><button class="hbtn" id="chpw" title="Change password">🔑</button><button class="hbtn" id="logout">Sign out</button></div>
    <nav>${NAV.filter(n => n[0] !== "admin" || isAdmin()).map(n => `<a href="#${n[0]}" data-nav="${n[0]}">${n[1]}<span class="dot hide" id="dot-${n[0]}"></span></a>`).join("")}</nav>
    </header><main id="view"></main>`;
  $("#siteSel").onchange = e => setSite(e.target.value);
  $("#logout").onclick = () => sb.auth.signOut();
  $("#chpw").onclick = () => passwordView(false);
  $("#mypin").onclick = () => pinView(S.hasPin);
  refreshDots();
}
function setSite(id) { S.site = id; localStorage.setItem("dc_site", id); const s = $("#siteSel"); if (s) s.value = id; route(); }
async function refreshDots() {
  try {
    let qi = sb.from("issues").select("id", { count: "exact", head: true }).neq("status", "closed");
    if (S.site) qi = qi.eq("site", S.site);
    const [iss, wit, chg] = await Promise.all([qi,
      sb.from("mfa_log").select("id", { count: "exact", head: true }).eq("witness_id", S.user.id).is("witness_confirmed_at", null),
      S.me.cm_role ? sb.from("changes").select("id,status,steps,step,requested_by").eq("status", "pending") : Promise.resolve({ data: [] })]);
    const set = (k, n) => { const d = $("#dot-" + k); if (d) { d.textContent = n; d.classList.toggle("hide", !n); } };
    set("issues", iss.count || 0); set("mfa", wit.count || 0); set("changes", (chg.data || []).filter(canApprove).length);
    const nn = await sb.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null); set("home", nn.count || 0);
  } catch (e) { }
}
addEventListener("hashchange", route);
addEventListener("unhandledrejection", e => e.preventDefault());   // errors are already shown as a toast
async function route() {
  if (!S.me || !$("#view")) return;
  closeModal();
  const [name, arg] = (location.hash.slice(1) || "home").split("/");
  $$("nav a").forEach(a => a.classList.toggle("on", a.dataset.nav === (name === "run" ? "check" : name === "rack" ? "racks" : name)));
  $("#view").innerHTML = `<p class="muted">Loading…</p>`;
  const V = { home: viewHome, check: viewCheck, run: viewRun, mfa: viewMfa, racks: viewRacks, rack: viewRack, issues: viewIssues, changes: viewChanges, kpi: viewKpi, admin: viewAdmin };
  try { await (V[name] || viewHome)(arg); }
  catch (e) { console.error(e); $("#view").innerHTML = `<div class="card">Could not load this page. ${esc(niceErr(e))}</div>`; }
  refreshDots();
}

/* ---------------- HOME ---------------- */
async function viewHome() {
  const t = dayStr();
  const from = new Date(t + "T00:00:00+02:00").toISOString();
  let qi = sb.from("issues").select("id,severity,title,site,opened_at,status").neq("status", "closed").order("opened_at", { ascending: false });
  let qr = sb.from("checklist_runs").select("id,site,kind,shift,tech_name,signed_at,started_at,eng_decision,eng_name,created_by").gte("started_at", from).order("started_at", { ascending: false });
  let qm = sb.from("mfa_log").select("id,site,time_in,custodian,purpose,component_id").is("time_out", null);
  let qk = sb.from("rack_usage").select("u_total,used_u,kw_cap,kw_used").eq("active", true);
  const mStart = new Date(t.slice(0, 8) + "01T00:00:00+02:00").toISOString();
  let qw = sb.from("checklist_runs").select("id,created_by,signed_at").eq("kind", "shift").not("signed_at", "is", null).is("eng_decision", null);
  let qt = sb.from("tool_issues").select("id,tool,tool_tag,condition,reporter_name,created_at,run_id,site").neq("status", "closed").order("created_at", { ascending: false });
  let qe = sb.from("checklist_runs").select("id,tech_name,signed_at,started_at").eq("kind", "engineer_round").gte("started_at", mStart);
  let qc = sb.from("changes").select("id,status,steps,step,requested_by,planned_start").in("status", ["pending", "approved", "in_progress", "completed"]);
  if (S.site) { qi = qi.eq("site", S.site); qr = qr.eq("site", S.site); qm = qm.eq("site", S.site); qk = qk.eq("site", S.site); qc = qc.eq("site", S.site); qw = qw.eq("site", S.site); qt = qt.eq("site", S.site); qe = qe.eq("site", S.site); }
  const notes = await sb.from("notifications").select("*").is("read_at", null).order("id", { ascending: false }).limit(20).then(r => r.data || []);
  const [waitC, tIss, eRound] = await Promise.all([qw.then(r => r.data || []), qt.then(r => r.data || []), qe.then(r => r.data || [])]);
  const isEng = isAdmin() || S.me.job === "engineer";
  const waitMine = waitC.filter(r => r.created_by !== S.user.id);
  const waitOld = waitMine.filter(r => Date.now() - new Date(r.signed_at) > 12 * 3600000).length;
  const er = eRound.find(r => r.signed_at) || eRound[0];
  const erCls = er && er.signed_at ? "good" : +t.slice(8, 10) > 25 ? "bad" : "warn";
  const mName = new Date().toLocaleDateString("en-GB", { timeZone: TZ, month: "short" });
  const jobOf = id => (S.people.find(p => p.id === id) || {}).job;
  const [iss, runs, open, racks, chg, mine] = await Promise.all([q(qi), q(qr), q(qm), q(qk), q(qc),
    q(sb.from("mfa_log").select("id,site,time_in,custodian,purpose,created_by").eq("witness_id", S.user.id).is("witness_confirmed_at", null))]);
  const cnt = s => iss.filter(i => i.severity === s).length;
  const uT = racks.reduce((a, r) => a + r.u_total, 0), uU = racks.reduce((a, r) => a + r.used_u, 0);
  const kC = racks.reduce((a, r) => a + (+r.kw_cap || 0), 0), kU = racks.reduce((a, r) => a + (+r.kw_used || 0), 0);
  const hrs = S.settings.mfa_open_hours || 4;
  const late = open.filter(m => Date.now() - new Date(m.time_in) > hrs * 3600000).length;
  $("#view").innerHTML = `${notes.length ? `<div class="card" style="border-left:5px solid var(--acc);margin-bottom:12px"><div class="row"><b>🔔 Notifications (${notes.length})</b><div class="grow"></div><button class="btn sm" id="nread">Mark all read</button></div>
      ${notes.map(n => `<div style="padding:8px 0;border-top:1px solid var(--line)"><b>${esc(n.title)}</b> <span class="small muted">${fmtDT(n.created_at)}</span><div class="small" style="white-space:pre-wrap">${esc(n.body || "")}</div></div>`).join("")}</div>` : ""}
    <h1>${esc(siteName(S.site))} — ${esc(fmtD(new Date()))}</h1>
    <div class="tiles">
      <div class="tile click ${iss.length ? "bad" : "good"}" data-go="issues"><div class="v">${iss.length}</div><div class="l">Open issues · ${cnt("critical")} critical · ${cnt("high")} high</div></div>
      <div class="tile click ${runs.some(r => r.signed_at) ? "good" : "warn"}" data-go="check"><div class="v">${runs.filter(r => r.signed_at).length}/${runs.length}</div><div class="l">Checklists signed today</div></div>
      <div class="tile click ${late ? "bad" : ""}" data-go="mfa"><div class="v">${open.length}</div><div class="l">MFA sessions still open${late ? ` · ${late} over ${hrs} h` : ""}</div></div>
      <div class="tile click ${mine.length ? "warn" : ""}" data-go="mfa"><div class="v">${mine.length}</div><div class="l">Waiting for your witness confirmation</div></div>
      <div class="tile click" data-go="racks"><div class="v">${uT ? Math.round(uU / uT * 100) : 0}%</div><div class="l">Rack space used (${uU}/${uT} U)</div></div>
      <div class="tile click ${chg.filter(canApprove).length ? "bad" : ""}" data-go="changes"><div class="v">${chg.filter(c => c.status === "pending").length}</div><div class="l">Changes waiting approval${chg.filter(canApprove).length ? ` · <b>${chg.filter(canApprove).length} need you</b>` : ""} · ${chg.filter(c => c.status === "in_progress").length} in progress · ${chg.filter(c => c.status === "approved" && c.planned_start && dayStr(new Date(c.planned_start)) === t).length} planned today</div></div>
      <div class="tile click ${kC && kU / kC > 0.85 ? "warn" : ""}" data-go="racks"><div class="v">${kC ? Math.round(kU / kC * 100) : 0}%</div><div class="l">Rack power planned (${kU.toFixed(1)}/${kC} kW)</div></div>
      ${isEng ? `<div class="tile click ${waitOld ? "bad" : waitMine.length ? "warn" : "good"}" data-go="check"><div class="v">${waitMine.length}</div><div class="l">Waiting your concurrence${waitOld ? ` · ${waitOld} over 12 h` : ""}</div></div>` : ""}
      <div class="tile click ${tIss.length ? "warn" : "good"}" data-go="check"><div class="v">${tIss.length}</div><div class="l">Tool issues open · ${tIss.filter(x => x.tool === "laptop").length} laptop · ${tIss.filter(x => x.tool === "fluke").length} Fluke</div></div>
      <div class="tile click ${erCls}" data-go="check"><div class="v">${er ? (er.signed_at ? "Done" : "Started") : "Due"}</div><div class="l">Engineer round · ${esc(mName)}${er ? ` · by ${esc(er.tech_name)}${er.signed_at ? " · " + esc(fmtD(er.signed_at)) : ""}` : ""}</div></div>
    </div>
    <h2>Latest open issues</h2>
    ${iss.length ? `<div class="tw"><table class="t"><tr><th>Severity</th><th>Issue</th><th>Site</th><th>Age</th></tr>
      ${iss.slice(0, 8).map(i => `<tr class="click" data-issue="${i.id}"><td>${sevBadge(i.severity)}</td><td>${esc(i.title)}</td><td>${esc(i.site)}</td><td class="nowrap">${age(i.opened_at)}</td></tr>`).join("")}</table></div>`
      : `<div class="card muted">No open issues 👍</div>`}
    ${tIss.length ? `<h2>Tool issues open</h2><div class="tw"><table class="t"><tr><th>Tool</th><th>Tag</th><th>Condition</th><th>Reported by</th><th>Site</th><th>Age</th></tr>
      ${tIss.slice(0, 8).map(x => `<tr class="click" data-run="${x.run_id}"><td>${esc((TOOLS[x.tool] || ["", x.tool])[1])}</td><td>${esc(x.tool_tag || "")}</td><td>${esc((TCOND[x.condition] || ["", x.condition])[1])}</td><td>${esc(x.reporter_name || "")}</td><td>${esc(x.site)}</td><td class="nowrap">${age(x.created_at)}</td></tr>`).join("")}</table></div>` : ""}
    <h2>Today's checklists</h2>
    ${runs.length ? `<div class="tw"><table class="t"><tr><th>Site</th><th>Shift</th><th>On duty</th><th>Started</th><th>Status</th><th>Engineer</th></tr>
      ${runs.map(r => `<tr class="click" data-run="${r.id}"><td>${esc(r.site)}</td><td>${r.kind === "engineer_round" ? "Monthly round" : esc(r.shift)}</td><td>${esc(r.tech_name)} ${jobOf(r.created_by) === "engineer" ? `<span class="badge b-low">Engineer</span>` : jobOf(r.created_by) === "technician" ? `<span class="badge b-gray">Technician</span>` : jobOf(r.created_by) ? `<span class="badge b-gray">Manager</span>` : ""}</td><td>${fmtT(r.started_at)}</td><td>${r.signed_at ? `<span class="badge b-ok">Signed ${fmtT(r.signed_at)}</span>` : `<span class="badge b-wait">In progress</span>`}</td><td>${concurBadge(r)}</td></tr>`).join("")}</table></div>`
      : `<div class="card muted">No checklist started today.${canEdit() ? ` <a href="#check">Start one</a>` : ""}</div>`}`;
  $$("[data-go]").forEach(b => b.onclick = () => location.hash = b.dataset.go);
  const nr = $("#nread"); if (nr) nr.onclick = async () => { await q(sb.from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null)); route(); };
  $$("[data-issue]").forEach(r => r.onclick = () => openIssue(+r.dataset.issue));
  $$("[data-run]").forEach(r => r.onclick = () => location.hash = "run/" + r.dataset.run);
}

/* ---------------- CHECKLIST ---------------- */
const JOBS = { technician: "Technician", engineer: "Engineer", supervisor: "Supervisor" };
const KIND = { shift: "Shift checklist", engineer_round: "Engineer monthly round" };
async function viewCheck() {
  if (needSite("Daily checklist")) return;
  const runs = await q(sb.from("checklist_runs").select("*").eq("site", S.site).order("started_at", { ascending: false }).limit(60));
  const h = +new Date().toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false });
  const shift = h >= 7 && h < 15 ? "Morning" : h >= 15 && h < 23 ? "Evening" : "Night";
  const month = dayStr().slice(0, 7);
  const round = runs.find(r => r.kind === "engineer_round" && (r.round_month || "").slice(0, 7) === month);
  const job = S.me.job || "";
  const canShift = canEdit() && (job === "technician" || job === "engineer" || isAdmin());
  const canRound = canEdit() && (job === "engineer" || isAdmin()) && !round;
  $("#view").innerHTML = `<h1>Checklists — ${esc(siteName(S.site))}</h1>
    <div class="tiles" style="margin-bottom:12px">
      <div class="tile ${round && round.signed_at ? "good" : "warn"}"><div class="v">${round ? (round.signed_at ? "Done" : "Started") : "Due"}</div>
        <div class="l">Engineer monthly round — ${esc(new Date().toLocaleDateString("en-GB", { timeZone: TZ, month: "long", year: "numeric" }))}${round ? ` · ${esc(round.tech_name)}` : ""}</div></div>
    </div>
    ${needsPin() && !S.hasPin ? `<div class="card" style="border-left:5px solid var(--acc);margin-bottom:10px"><b>Set your personal PIN first</b><span class="ar">أنشئ رقمك السري أولًا</span>
      <div class="small muted">You need it to start and sign checklists${S.me.job === "engineer" ? " and to concur" : ""}. / تحتاجه لبدء القائمة وتوقيعها${S.me.job === "engineer" ? " واعتمادها" : ""}.</div>
      <button class="btn acc" id="setpin" style="margin-top:8px">🔢 Set my PIN / إنشاء الرقم السري</button></div>` : ""}
    ${canShift || canRound ? `<div class="card"><form id="nf" class="row" style="align-items:flex-end">
      <div class="grow"><div class="small muted">On duty</div><b>${esc(S.me.full_name)}</b> · ${esc(showPhone(S.me.phone) || "")}${job ? ` · ${esc(JOBS[job])}` : ""}</div>
      <label class="f">Type<select id="nk">${canShift ? `<option value="shift">${KIND.shift}</option>` : ""}${canRound ? `<option value="engineer_round">${KIND.engineer_round}</option>` : ""}</select></label>
      <label class="f" id="nsl">Shift<select id="ns">${["Morning", "Evening", "Night"].map(s => `<option ${s === shift ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      <button class="btn acc">＋ Start</button></form>
      <div class="small muted" style="margin-top:6px">Your name and mobile are recorded as the person on duty. Each shift the portal picks one item in every room at random that needs a photo, even when everything is normal.</div></div>`
      : canEdit() ? `<div class="card small">Your account has no job set (Technician or Engineer). Ask the admin to set it in Admin → Users.</div>` : ""}
    <h2>Recent checklists</h2>
    ${runs.length ? `<div class="tw"><table class="t"><tr><th>Date</th><th>Type</th><th>Shift</th><th>On duty</th><th>Mobile</th><th>Status</th><th>Engineer</th></tr>
    ${runs.map(r => `<tr class="click" data-run="${r.id}"><td class="nowrap">${fmtDT(r.started_at)}</td><td>${r.kind === "engineer_round" ? `<span class="badge b-low">Engineer round</span>` : "Shift"}</td><td>${r.kind === "engineer_round" ? "" : esc(r.shift)}</td><td>${esc(r.tech_name)}</td><td class="nowrap">${esc(showPhone(r.tech_phone) || "")}</td>
      <td>${r.signed_at ? `<span class="badge b-ok">Signed ${fmtDT(r.signed_at)}</span>` : `<span class="badge b-wait">In progress</span>`}</td><td>${concurBadge(r)}</td></tr>`).join("")}</table></div>`
      : `<div class="card muted">No checklists yet.</div>`}`;
  $$("[data-run]").forEach(r => r.onclick = () => location.hash = "run/" + r.dataset.run);
  const sp = $("#setpin"); if (sp) sp.onclick = () => pinView(false);
  const nf = $("#nf");
  if (nf) {
    const sync = () => { $("#nsl").style.display = $("#nk").value === "shift" ? "" : "none"; };
    $("#nk").onchange = sync; sync();
    nf.onsubmit = async e => {
      e.preventDefault();
      const kind = $("#nk").value;
      if (!S.hasPin) return pinView(false);
      const pin = await pinPrompt(`Start as ${esc(S.me.full_name)}`, "Enter your personal PIN to put your name on this checklist. / أدخل رقمك السري لتسجيل اسمك على هذه القائمة.");
      if (!pin) return;
      const r = await q(sb.rpc("start_run_pin", { p_site: S.site, p_kind: kind, p_shift: kind === "shift" ? $("#ns").value : "Morning", p_pin: pin }));
      if (!r.ok) return toast(r.error, true);
      location.hash = "run/" + r.id;
    };
  }
}

async function viewRun(id) {
  id = +id;
  const run = await q(sb.from("checklist_runs").select("*").eq("id", id).maybeSingle());
  if (!run) { $("#view").innerHTML = `<div class="card">Checklist not found.</div>`; return; }
  const [items, results, tools] = await Promise.all([
    q(sb.from("checklist_items").select("*").eq("active", true).or(`site.is.null,site.eq.${run.site}`).order("sort").order("id")),
    q(sb.from("checklist_results").select("*").eq("run_id", id)),
    sb.from("tool_issues").select("*").eq("run_id", id).order("id").then(r => r.data || [])]);
  const R = {}; results.forEach(r => R[r.item_id] = r);
  await loadPhotos(results.flatMap(r => r.photo_ids && r.photo_ids.length ? r.photo_ids : [r.photo_id]));
  const pidsOf = r => (r.photo_ids && r.photo_ids.length ? r.photo_ids : r.photo_id ? [r.photo_id] : []);
  const locked = !!run.signed_at && !isAdmin();
  const editable = canEdit() && !locked && (run.created_by === S.user.id || isAdmin());
  const areas = [...new Set(items.map(i => i.area))];
  const PH = new Set((run.photo_items || []).map(Number));
  const needPhoto = it => it.photo_required || PH.has(it.id);
  const itemHTML = it => {
    const r = R[it.id] || {};
    const cls = r.ok === true ? "okk" : r.ok === false ? "bad" : "";
    const ctl = it.kind === "check"
      ? `<div class="seg"><button class="y ${r.ok === true ? "on" : ""}" data-ok="1" ${editable ? "" : "disabled"}>✓ ${esc(it.ok_label || "Accepted")}<span class="ar"> ${esc(it.ok_label_ar || "مقبول")}</span></button><button class="n ${r.ok === false ? "on" : ""}" data-ok="0" ${editable ? "" : "disabled"}>✗ ${esc(it.bad_label || "Faulty")}<span class="ar"> ${esc(it.bad_label_ar || "معطل")}</span></button></div>`
      : `<input class="read ${r.ok === true ? "okv" : r.ok === false ? "badv" : ""}" type="number" inputmode="decimal" step="any" value="${r.value ?? ""}" placeholder="—" ${editable ? "" : "disabled"}>
         <span class="range">${esc(it.unit || "")}${it.min_ok !== null || it.max_ok !== null ? ` · ok ${it.min_ok ?? "…"}–${it.max_ok ?? "…"}` : ""}</span>`;
    const ph = pidsOf(r).filter(id => photoCache[id]).map(id => `<img class="thumb" src="${photoCache[id]}" alt="">`).join("");
    return `<div class="item ${cls}" data-item="${it.id}">
      <div class="ttl">${esc(it.title)}${it.title_ar ? `<span class="ar">${esc(it.title_ar)}</span>` : ""}${it.photo_required ? `<span class="req">📷 photo required</span>` : PH.has(it.id) ? `<span class="req">📷 photo this shift</span>` : ""}</div>
      <div class="ctl">${ctl}</div>
      <div class="extra"><input type="text" class="note" placeholder="Remarks (optional) / ملاحظات (اختياري)" value="${esc(r.note || "")}" ${editable ? "" : "disabled"}>
        ${editable && pidsOf(r).length < PHOTO_MAX_PER_ITEM ? camButton('class="camin"') : ""}<span class="ph">${ph}</span></div></div>`;
  };
  $("#view").innerHTML = `<div class="row"><a href="#check" class="btn sm">← Back</a><div class="grow"></div>
      <button class="btn sm" id="prt">🖨 Print / PDF</button>${isAdmin() ? `<button class="btn sm danger" id="del">Delete</button>` : ""}</div>
    <h1 style="margin-top:12px">${esc(run.site)} · ${run.kind === "engineer_round" ? "Engineer monthly round" : esc(run.shift) + " shift checklist"}</h1>
    <div class="muted">On duty: <b>${esc(run.tech_name)}</b>${run.tech_phone ? ` · ${esc(showPhone(run.tech_phone))}` : ""} · started ${fmtDT(run.started_at)} · ${PH.size} room photo(s) asked ·
      ${run.signed_at ? `<span class="badge b-ok">Signed ${fmtDT(run.signed_at)}</span>` : `<span class="badge b-wait">In progress</span>`}
      · <span id="prog"></span></div>
    ${!editable && !run.signed_at ? `<div class="card small" style="margin-top:10px">Only the person on duty who started this checklist (or an admin) can fill it.</div>` : ""}
    <div id="items">${areas.map(a => { const f = items.find(i => i.area === a); return `<div class="area">${esc(a)}${f && f.area_ar ? `<span class="ar">${esc(f.area_ar)}</span>` : ""}</div>` + items.filter(i => i.area === a).map(itemHTML).join(""); }).join("")}</div>
    ${toolIssuesHTML(run, tools, editable && !run.signed_at)}
    ${concurHTML(run)}
    ${editable && !run.signed_at ? `<div class="stick"><button class="btn ok" id="sign">✍ Sign & lock checklist<span class="small" style="opacity:.85"> · توقيع</span></button></div>` : ""}`;

  const prog = () => {
    const done = items.filter(i => R[i.id] && R[i.id].ok !== null && R[i.id].ok !== undefined).length;
    const bad = items.filter(i => R[i.id] && R[i.id].ok === false).length;
    $("#prog").innerHTML = `${done}/${items.length} done${bad ? ` · <b style="color:var(--bad)">${bad} need${bad === 1 ? "s" : ""} action</b>` : ""}`;
  };
  prog();
  const save = async (itemId, patch, el) => {
    const before = R[itemId] ? R[itemId].ok : null;
    const row = await q(sb.from("checklist_results").upsert({ run_id: id, item_id: itemId, ...patch }, { onConflict: "run_id,item_id" }).select().single());
    R[itemId] = row;
    const box = $(`.item[data-item="${itemId}"]`);
    box.classList.remove("okk", "bad", "miss");
    if (row.ok === true) box.classList.add("okk");
    if (row.ok === false) box.classList.add("bad");
    const rd = $(".read", box);
    if (rd) { rd.classList.toggle("okv", row.ok === true); rd.classList.toggle("badv", row.ok === false); }
    if (row.ok === false && before !== false) { const it0 = items.find(i => i.id === itemId) || {}; toast(`⚠ ${it0.bad_label || "Faulty"}: logged as an issue on the Issues board`); }
    prog();
  };
  if (editable) $$(".item").forEach(box => {
    const itemId = +box.dataset.item;
    $$("[data-ok]", box).forEach(b => b.onclick = async () => {
      const it = items.find(i => i.id === itemId) || {};
      if (b.dataset.ok === "0" && it.bad_ask) {
        const ans = await askText(it.bad_ask, it.bad_ask_ar, (R[itemId] || {}).note || "");
        if (!ans) return;
        $(".note", box).value = ans;
        $$("[data-ok]", box).forEach(x => x.classList.remove("on")); b.classList.add("on");
        return save(itemId, { ok: false, note: ans }, box);
      }
      $$("[data-ok]", box).forEach(x => x.classList.remove("on")); b.classList.add("on");
      await save(itemId, { ok: b.dataset.ok === "1" }, box);
    });
    const rd = $(".read", box);
    if (rd) rd.onchange = () => save(itemId, { value: num(rd.value) }, box);
    $(".note", box).onchange = e => save(itemId, { note: e.target.value.trim() || null }, box);
    const cam = $(".camin", box);
    if (cam) cam.onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      e.target.value = "";
      const cur = pidsOf(R[itemId] || {});
      if (cur.length >= PHOTO_MAX_PER_ITEM) return toast(`Up to ${PHOTO_MAX_PER_ITEM} photos per item. / حتى ${PHOTO_MAX_PER_ITEM} صور لكل بند.`, true);
      if (!(await isFreshCameraShot(f))) return toast("Only photos taken now with the camera are allowed. / يُسمح فقط بالصور الملتقطة الآن بالكاميرا.", true);
      toast("Saving photo…");
      const it = items.find(i => i.id === itemId);
      const p = await savePhoto(f, "checklist", `${run.site} · ${it.title}`, { max: PHOTO_MAX_EDGE, qual: PHOTO_QUALITY });
      photoCache[p.id] = p.data;
      const ids = [...cur, p.id];
      await save(itemId, { photo_ids: ids, photo_id: ids[0] }, box);
      R[itemId] = Object.assign(R[itemId] || {}, { photo_ids: ids, photo_id: ids[0] });
      $(".ph", box).innerHTML = ids.filter(id => photoCache[id]).map(id => `<img class="thumb" src="${photoCache[id]}" alt="">`).join("");
      $$(".ph img", box).forEach(img => img.onclick = () => showImg(img.src));
      if (ids.length >= PHOTO_MAX_PER_ITEM) { const c = $(".cam", box); if (c) c.remove(); }
    };
  });
  $$(".ph img").forEach(img => img.onclick = () => showImg(img.src));
  const sign = $("#sign");
  if (sign) sign.onclick = async () => {
    const noName = items.filter(i => i.bad_ask && (R[i.id] || {}).ok === false && !((R[i.id] || {}).note || "").trim());
    if (noName.length) {
      noName.forEach(i => $(`.item[data-item="${i.id}"]`).classList.add("miss"));
      $(`.item[data-item="${noName[0].id}"]`).scrollIntoView({ block: "center" });
      return toast(`${noName[0].bad_ask} / ${noName[0].bad_ask_ar || ""}`, true);
    }
    if (!S.hasPin) return pinView(false);
    const pin = await pinPrompt("Sign & lock checklist", `Signing as <b>${esc(run.tech_name)}</b>. Enter your personal PIN. / التوقيع باسم ${esc(run.tech_name)}. أدخل رقمك السري.`);
    if (!pin) return;
    const res = await q(sb.rpc("sign_run_pin", { p_id: id, p_pin: pin }));
    if (res.pin_error) return toast(res.pin_error, true);
    if (!res.ok) {
      items.forEach(i => {
        const r = R[i.id] || {};
        const miss = r.ok === null || r.ok === undefined || (needPhoto(i) && !r.photo_id);
        $(`.item[data-item="${i.id}"]`).classList.toggle("miss", miss);
      });
      const first = $(".item.miss"); if (first) first.scrollIntoView({ behavior: "smooth", block: "center" });
      return toast(`Not ready: ${res.missing} item(s) not answered, ${res.photos} required photo(s) missing`, true);
    }
    toast("Checklist signed ✓"); route();
  };
  $("#prt").onclick = () => printRun(run, items, R, PH, tools);
  wireToolIssues(run, tools);
  wireConcur(run);
  const del = $("#del");
  if (del) del.onclick = async () => {
    if (!confirm("Delete this checklist and all its answers?")) return;
    await q(sb.from("checklist_runs").delete().eq("id", id)); location.hash = "check";
  };
}
function printRun(run, items, R, PH, tools) {
  PH = PH || new Set(); tools = tools || [];
  printHTML(`<h1>${esc(BRAND())} — ${run.kind === "engineer_round" ? "Engineer Monthly Round" : "Daily Checklist"}</h1>
    <div class="meta">Site: <b>${esc(siteName(run.site))}</b> · ${run.kind === "engineer_round" ? "Month: <b>" + esc((run.round_month || "").slice(0, 7)) + "</b>" : "Shift: <b>" + esc(run.shift) + "</b>"} · On duty: <b>${esc(run.tech_name)}</b> · Mobile: <b>${esc(showPhone(run.tech_phone) || "")}</b><br>
    Started: ${fmtDT(run.started_at)} · ${run.signed_at ? "Signed: " + fmtDT(run.signed_at) : "NOT SIGNED"}</div>
    <table><tr><th>Area</th><th>Item</th><th>Result</th><th>Value</th><th>Remarks</th><th>Photos</th></tr>
    ${items.map(i => { const r = R[i.id] || {}; return `<tr><td>${esc(i.area)}</td><td>${esc(i.title)}</td>
      <td>${r.ok === true ? esc(i.ok_label || "Accepted") : r.ok === false ? `<b>${esc((i.bad_label || "Faulty").toUpperCase())}</b>` : "—"}</td>
      <td>${r.value ?? ""} ${r.value !== null && r.value !== undefined ? esc(i.unit || "") : ""}</td><td>${esc(r.note || "")}</td>
      <td>${(() => { const ids = (r.photo_ids && r.photo_ids.length ? r.photo_ids : r.photo_id ? [r.photo_id] : []).filter(id => photoCache[id]); return ids.length ? ids.map(id => `<img src="${photoCache[id]}">`).join(" ") : PH.has(i.id) ? "<b>MISSING</b>" : ""; })()}</td></tr>`; }).join("")}</table>
    <h2 style="margin-top:16px">Tool issues (laptop / Fluke / other)</h2>
    ${tools.length ? `<table><tr><th>#</th><th>Time</th><th>Tool</th><th>Tool ID</th><th>Condition</th><th>Description</th><th>Reported by</th><th>Status</th></tr>
      ${tools.map((x, n) => `<tr><td>${n + 1}</td><td>${fmtDT(x.created_at)}</td><td>${esc(TOOLS[x.tool][1])}</td><td>${esc(x.tool_tag || "")}</td><td>${esc(TCOND[x.condition][1])}</td><td dir="auto">${esc(x.description)}</td><td>${esc(x.reporter_name || "")}</td><td>${x.status === "closed" ? "Closed" : "Open"}</td></tr>`).join("")}</table>` : `<p>No tool issues reported on this checklist.</p>`}
    <h2 style="margin-top:16px">Night shift responsible engineer — concurrence</h2>
    <table><tr><th>Engineer</th><td>${esc(run.eng_name || "—")}</td></tr><tr><th>Decision</th><td><b>${run.eng_decision === "concur" ? "Concurred" : run.eng_decision === "not_concur" ? "NOT concurred" : "Pending"}</b></td></tr>
      <tr><th>Comments</th><td dir="auto">${esc(run.eng_comment || "")}</td></tr><tr><th>Date / time</th><td>${run.eng_at ? fmtDT(run.eng_at) + " — confirmed with the engineer's personal PIN" : ""}</td></tr></table>
    <p style="margin-top:14px">Printed ${fmtDT(new Date())} by ${esc(S.me.full_name)}</p>`);
}

/* ---------------- tool issues (Arabic first, for technicians) ---------------- */
const TOOLS = { laptop: ["لابتوب", "Laptop"], fluke: ["جهاز قياس Fluke", "Fluke meter"], other: ["أداة أخرى", "Other tool"] };
const TCOND = {
  not_working: ["لا تعمل", "Not working"], partial: ["تعمل جزئيًا", "Partially working"], damaged: ["تالفة / مكسورة", "Damaged / broken"],
  battery: ["مشكلة في البطارية أو الشاحن", "Battery / charger problem"], calibration: ["تحتاج معايرة", "Needs calibration"], missing: ["مفقودة", "Missing"]
};
function toolIssuesHTML(run, tools, canAdd) {
  const canClose = isAdmin() || (S.me.job === "engineer" && canEdit());
  return `<div class="card" dir="rtl" lang="ar" style="margin-top:16px;border-right:5px solid var(--acc)">
    <h2 style="margin-top:0">🔧 بلاغ أعطال الأدوات<span class="small muted" style="display:block;direction:ltr;text-align:right">Tool issues — laptop / Fluke / other tools</span></h2>
    ${canAdd ? `<div class="small muted" style="margin-bottom:8px">إذا كان هناك عطل في اللابتوب أو جهاز القياس Fluke أو أي أداة أخرى، سجّله هنا. يظهر البلاغ في التقرير ويراجعه المهندس المسؤول عن الوردية الليلية.</div>
    <form id="tif" class="grid2">
      <label class="f">نوع الأداة<select id="ti_tool">${Object.entries(TOOLS).map(([k, v]) => `<option value="${k}">${v[0]} - ${v[1]}</option>`).join("")}</select></label>
      <label class="f">حالة الأداة<select id="ti_cond">${Object.entries(TCOND).map(([k, v]) => `<option value="${k}">${v[0]} - ${v[1]}</option>`).join("")}</select></label>
      <label class="f">رقم الأداة أو الرقم التسلسلي (اختياري)<input type="text" id="ti_tag" dir="auto" placeholder="مثال: LT-03 أو Fluke 376 FC"></label>
      <label class="f" style="grid-column:1/-1">وصف المشكلة<textarea id="ti_desc" dir="auto" required placeholder="اكتب ماذا حدث، ومتى لاحظت المشكلة، وهل الأداة ما زالت قابلة للاستخدام..."></textarea></label>
      <div><button class="btn acc">＋ إضافة البلاغ</button></div></form>` : ""}
    ${tools.length ? tools.map((x, n) => `<div style="border-top:1px solid var(--line);padding:8px 0">
        <div class="row"><b>#${n + 1} · ${esc(TOOLS[x.tool][0])}</b><span class="badge b-wait">${esc(TCOND[x.condition][0])}</span>${x.tool_tag ? `<span class="small"><bdi>${esc(x.tool_tag)}</bdi></span>` : ""}
          <span class="badge ${x.status === "closed" ? "b-ok" : "b-bad"}">${x.status === "closed" ? "تم الإغلاق" : "مفتوح"}</span><div class="grow"></div>
          ${x.status !== "closed" && canClose ? `<button class="btn sm" data-tclose="${x.id}">إغلاق / Close</button>` : ""}</div>
        <div dir="auto" style="margin-top:4px">${esc(x.description)}</div>
        <div class="small muted"><bdi>${fmtDT(x.created_at)}</bdi> · <bdi>${esc(x.reporter_name || "")}</bdi></div></div>`).join("")
      : `<div class="small muted">لا توجد بلاغات أعطال أدوات في هذه القائمة. <span dir="ltr">No tool issues reported.</span></div>`}
  </div>`;
}
function wireToolIssues(run, tools) {
  const f = $("#tif");
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    const desc = $("#ti_desc").value.trim();
    if (!desc) return toast("من فضلك اكتب وصفًا للمشكلة / Please describe the problem", true);
    await q(sb.from("tool_issues").insert({ run_id: run.id, site: run.site, tool: $("#ti_tool").value, condition: $("#ti_cond").value, tool_tag: $("#ti_tag").value.trim() || null, description: desc }));
    toast("تم تسجيل البلاغ / Report added"); route();
  };
  $$("[data-tclose]").forEach(b => b.onclick = async () => {
    await q(sb.from("tool_issues").update({ status: "closed", closed_by: S.user.id, closed_at: new Date().toISOString() }).eq("id", +b.dataset.tclose));
    toast("Closed"); route();
  });
}

/* ---------------- engineer concurrence ---------------- */
function concurBadge(r) {
  if (r.kind !== "shift") return "";
  if (r.eng_decision === "concur") return `<span class="badge b-ok">Concurred · ${esc(r.eng_name || "")}</span>`;
  if (r.eng_decision === "not_concur") return `<span class="badge b-bad">Not concurred · ${esc(r.eng_name || "")}</span>`;
  return r.signed_at ? `<span class="badge b-wait">Waiting engineer</span>` : "";
}
function concurHTML(run) {
  if (run.kind !== "shift") return "";
  const head = `<h2 style="margin-top:0">Night shift responsible engineer — concurrence<span class="ar">اعتماد المهندس المسؤول عن الوردية الليلية</span></h2>`;
  if (run.eng_decision) return `<div class="card" style="margin-top:12px;border-left:5px solid ${run.eng_decision === "concur" ? "var(--ok)" : "var(--bad)"}">${head}
      <div><b style="color:${run.eng_decision === "concur" ? "var(--ok)" : "var(--bad)"}">${run.eng_decision === "concur" ? "✓ Concurred / تمت الموافقة" : "✗ Not concurred / لم تتم الموافقة"}</b> — ${esc(run.eng_name)} · ${fmtDT(run.eng_at)}</div>
      ${run.eng_comment ? `<div dir="auto" style="margin-top:6px">${esc(run.eng_comment)}</div>` : ""}
      <div class="small muted" style="margin-top:6px">Confirmed with ${S.people.some(p => p.id === run.eng_id && p.job !== "engineer") ? "the manager's personal PIN, on behalf of the engineer" : "the engineer's personal PIN"}.</div></div>`;
  if (!run.signed_at) return `<div class="card small muted" style="margin-top:12px">${head}The engineer can concur after the technician signs. / يعتمد المهندس بعد توقيع الفني.</div>`;
  const engs = S.people.filter(p => p.active && (p.job === "engineer" || p.role === "admin") && p.id !== run.created_by)
    .sort((a, b) => (a.job === "engineer" ? 0 : 1) - (b.job === "engineer" ? 0 : 1) || a.full_name.localeCompare(b.full_name));
  if (!canEdit() && S.me.job !== "engineer" && !isAdmin()) return `<div class="card small" style="margin-top:12px">${head}<span class="badge b-wait">Waiting for the engineer</span></div>`;
  return `<div class="card" style="margin-top:12px;border-left:5px solid var(--warn)">${head}
    <form id="cnf" class="grid2">
      <label class="f">Engineer / المهندس<select id="cn_eng" required><option value="">Choose… / اختر…</option>${engs.map(p => `<option value="${p.id}" ${p.id === S.user.id && p.id !== run.created_by ? "selected" : ""}>${esc(p.full_name)}${p.job === "engineer" ? "" : " (manager — on behalf of the engineer)"}</option>`).join("")}</select></label>
      <label class="f">Decision / القرار<select id="cn_dec" required><option value="">Choose… / اختر…</option><option value="concur">Concur / أوافق على التقرير</option><option value="not_concur">Do not concur / لا أوافق</option></select></label>
      <label class="f" style="grid-column:1/-1">Comments (required if you do not concur) / ملاحظات (مطلوبة في حالة عدم الموافقة)<textarea id="cn_com" dir="auto"></textarea></label>
      <div><button class="btn ok">✍ Concur with my PIN / اعتماد بالرقم السري</button></div></form>
    ${engs.length ? "" : `<div class="small" style="color:var(--bad)">No engineer accounts yet — the admin sets Job = Engineer in Admin → Users.</div>`}</div>`;
}
function wireConcur(run) {
  const f = $("#cnf"); if (!f) return;
  f.onsubmit = async e => {
    e.preventDefault();
    const eng = $("#cn_eng").value, dec = $("#cn_dec").value, com = $("#cn_com").value.trim();
    if (!eng || !dec) return toast("Choose the engineer and the decision / اختر المهندس والقرار", true);
    if (dec === "not_concur" && !com) return toast("A comment is required when you do not concur / الملاحظات مطلوبة في حالة عدم الموافقة", true);
    const pin = await pinPrompt(`PIN of ${esc(personName(eng))}`, "The engineer enters his own personal PIN. / يدخل المهندس رقمه السري.");
    if (!pin) return;
    const r = await q(sb.rpc("concur_run", { p_id: run.id, p_engineer: eng, p_pin: pin, p_decision: dec, p_comment: com || null }));
    if (!r.ok) return toast(r.error, true);
    toast(dec === "concur" ? "Concurred ✓" : "Recorded as not concurred"); route();
  };
}

/* ---------------- MFA ---------------- */
async function viewMfa() {
  if (needSite("MFA key log")) return;
  const to = dayStr(), from = addDays(to, -30);
  const [comps, open, mine] = await Promise.all([
    q(sb.from("mfa_components").select("*").order("system").order("component")),
    q(sb.from("mfa_log").select("*").eq("site", S.site).is("time_out", null).order("time_in")),
    q(sb.from("mfa_log").select("*").eq("witness_id", S.user.id).is("witness_confirmed_at", null).order("time_in"))]);
  const C = {}; comps.forEach(c => C[c.id] = c);
  const live = comps.filter(c => c.active && (!c.site || c.site === S.site));
  const witnesses = S.people.filter(p => p.active && p.is_dc);
  const approvers = S.people.filter(p => p.active && p.role === "admin");
  const compName = id => C[id] ? `${C[id].system} — ${C[id].component}` : "#" + id;
  const hrs = S.settings.mfa_open_hours || 4;
  $("#view").innerHTML = `<h1>MFA key operation log — ${esc(siteName(S.site))}</h1>
    ${mine.length ? `<div class="card" style="border-color:var(--warn)"><h3 style="margin-top:0">⏳ Waiting for your confirmation as witness</h3>
      ${mine.map(m => `<div class="row" style="margin:6px 0"><span class="grow">${fmtDT(m.time_in)} · ${esc(compName(m.component_id))} · ${esc(m.purpose)} · custodian ${esc(m.custodian)} · logged by ${esc(personName(m.created_by))}</span>
        <button class="btn sm ok" data-confirm="${m.id}">I witnessed this ✓</button></div>`).join("")}</div><div class="spacer"></div>` : ""}
    <div class="card small" style="background:#f7f9fc"><b>Key handling steps</b> <span class="ar" style="display:inline">خطوات التعامل مع المفاتيح</span>
      <ol style="margin:6px 0 0 18px;padding:0">
        <li>The key custodian asks to enter the DC and open the HSM rack.<span class="ar">يطلب حامل المفتاح دخول مركز البيانات وفتح راك الـ HSM.</span></li>
        <li>The DC manager or a team head approves.<span class="ar">يوافق مدير مركز البيانات أو رئيس الفريق.</span></li>
        <li>The DC opens the safe's 1st lock and gives the rack's half PIN.<span class="ar">يفتح فريق مركز البيانات القفل الأول للخزنة ويعطي نصف الرقم السري للراك.</span></li>
        <li>Take the custodian's photo; the custodian signs here, with the DC witness.<span class="ar">تُلتقط صورة الحامل ويوقّع هنا بحضور شاهد من مركز البيانات.</span></li>
        <li>After the work, log the exit.<span class="ar">بعد الانتهاء سجّل وقت الخروج.</span></li></ol></div><div class="spacer"></div>
    ${canEdit() ? `<div class="card"><h3 style="margin-top:0">New entry (entrance)</h3><form id="mf">
      <div class="grid2">
        <label class="f">Key component<select id="mc" required><option value="">Choose…</option>
          ${live.map(c => `<option value="${c.id}">${esc(c.system)} — ${esc(c.component)}</option>`).join("")}</select></label>
        <label class="f">Custodian<input type="text" id="mcu" list="mcl" required placeholder="Name of the key custodian"><datalist id="mcl"></datalist></label>
        <label class="f">Purpose<input type="text" id="mp" list="mpl" required placeholder="e.g. Key loading"><datalist id="mpl">
          ${["Key loading", "Key change", "Key verification", "Safe check", "Audit"].map(x => `<option>${x}</option>`).join("")}</datalist></label>
        <label class="f">Witness (Data Center representative, not the custodian)<select id="mw" required><option value="">Choose…</option>
          ${witnesses.map(p => `<option value="${p.id}" ${p.id === S.user.id ? "selected" : ""}>${esc(p.full_name)}</option>`).join("")}</select></label>
        <label class="f">Approved by (DC manager or team head) / الموافقة<select id="mapp" required><option value="">Choose…</option>
          ${approvers.map(p => `<option value="${p.id}">${esc(p.full_name)}</option>`).join("")}</select></label>
      </div>
      <div class="row" style="align-items:flex-start;gap:16px">
        <div><div class="small" style="font-weight:600">Custodian photo ✱ (required) / صورة الحامل</div><div class="row">${camButton('id="mph"')}<span id="mphv"></span></div></div>
        <div class="grow"><div class="small" style="font-weight:600">Custodian signature (required) / توقيع الحامل</div>
          <canvas id="msig" width="520" height="140" style="border:1px dashed #9aa4b2;border-radius:8px;background:#fff;touch-action:none;max-width:100%"></canvas>
          <div><button type="button" class="btn sm" id="msigc">Clear / مسح</button></div></div>
      </div>
      <div class="row"><div class="grow"></div><button class="btn acc">Log entrance</button></div>
      <div class="small muted" style="margin-top:6px">If the witness is someone else, they confirm from their own login — until then the entry shows ⏳.</div>
    </form></div>` : ""}
    <h2>Open sessions (no exit time yet)</h2>
    ${open.length ? `<div class="tw"><table class="t"><tr><th>In</th><th>Component</th><th>Purpose</th><th>Custodian</th><th>Witness</th><th></th></tr>
      ${open.map(m => `<tr><td class="nowrap">${fmtDT(m.time_in)}${Date.now() - new Date(m.time_in) > hrs * 3600000 ? ` <span class="badge b-bad">over ${hrs} h</span>` : ""}</td>
        <td>${esc(compName(m.component_id))}</td><td>${esc(m.purpose)}</td><td>${esc(m.custodian)}</td>
        <td>${esc(m.witness_name)} ${m.witness_confirmed_at ? "✔" : "⏳"}</td>
        <td>${canEdit() ? `<button class="btn sm" data-out="${m.id}">Log exit</button>` : ""}</td></tr>`).join("")}</table></div>`
      : `<div class="card muted">None.</div>`}
    <h2>Log</h2>
    <div class="row"><label class="f">From<input type="date" id="lf1" value="${from}"></label><label class="f">To<input type="date" id="lf2" value="${to}"></label>
      <div class="grow"></div><button class="btn sm" id="mcsv">⬇ CSV</button><button class="btn sm" id="mprt">🖨 Print / PDF</button></div>
    <div id="mlog"></div>
    <h2>Key component register</h2><div id="mreg"></div>`;

  if (canEdit()) {
    $("#mc").onchange = () => {
      const c = C[$("#mc").value];
      $("#mcl").innerHTML = c ? [c.custodian, c.alternate].filter(x => x && x !== "—").map(x => `<option>${esc(x)}</option>`).join("") : "";
      if (c && c.custodian && c.custodian !== "—") $("#mcu").value = c.custodian;
    };
    let photoId = null, sigDirty = false;
    const cv = $("#msig"), g = cv.getContext("2d"); g.lineWidth = 2.4; g.lineCap = "round"; g.strokeStyle = "#0b2350";
    let drawing = false;
    const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
    cv.onpointerdown = e => { drawing = true; cv.setPointerCapture(e.pointerId); const [x, y] = pt(e); g.beginPath(); g.moveTo(x, y); };
    cv.onpointermove = e => { if (!drawing) return; const [x, y] = pt(e); g.lineTo(x, y); g.stroke(); sigDirty = true; };
    cv.onpointerup = cv.onpointercancel = () => { drawing = false; };
    $("#msigc").onclick = () => { g.clearRect(0, 0, cv.width, cv.height); sigDirty = false; };
    $("#mph").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      e.target.value = "";
      if (!(await isFreshCameraShot(f))) return toast("Only photos taken now with the camera are allowed. / يُسمح فقط بالصور الملتقطة الآن بالكاميرا.", true);
      const p = await savePhoto(f, "mfa", `${S.site} · MFA custodian`, { max: PHOTO_MAX_EDGE, qual: PHOTO_QUALITY }); photoId = p.id;
      $("#mphv").innerHTML = `<img class="thumb" src="${p.data}" alt="">`; $("#mphv img").onclick = () => showImg(p.data);
    };
    $("#mf").onsubmit = async e => {
      e.preventDefault();
      if (!photoId) return toast("Take the custodian's photo first. / التقط صورة الحامل أولًا.", true);
      if (!sigDirty) return toast("The custodian must sign in the box. / يجب أن يوقّع الحامل في المربع.", true);
      const sig = await q(sb.from("photos").insert({ kind: "mfa", data: cv.toDataURL("image/png") }).select("id").single());
      const ap = approvers.find(p => p.id === $("#mapp").value);
      await q(sb.from("mfa_log").insert({ site: S.site, component_id: +$("#mc").value, custodian: $("#mcu").value.trim(), purpose: $("#mp").value.trim(), witness_id: $("#mw").value, photo_id: photoId,
        custodian_sig_id: sig.id, approved_by: ap ? ap.id : null, approver_name: ap ? ap.full_name : null, created_by: S.user.id }));
      toast("Entrance logged"); route();
    };
  }
  $$("[data-out]").forEach(b => b.onclick = async () => {
    if (!confirm("Log exit time now?")) return;
    await q(sb.from("mfa_log").update({ time_out: new Date().toISOString() }).eq("id", +b.dataset.out));
    toast("Exit logged"); route();
  });
  $$("[data-confirm]").forEach(b => b.onclick = async () => {
    const ok = await q(sb.rpc("confirm_witness", { p_id: +b.dataset.confirm }));
    toast(ok ? "Confirmed ✓" : "Could not confirm", !ok); route();
  });

  let rows = [];
  const loadLog = async () => {
    const f = $("#lf1").value, t = $("#lf2").value;
    rows = await q(sb.from("mfa_log").select("*").eq("site", S.site)
      .gte("time_in", new Date(f + "T00:00:00+02:00").toISOString()).lt("time_in", new Date(addDays(t, 1) + "T00:00:00+02:00").toISOString())
      .order("time_in", { ascending: false }));
    await loadPhotos(rows.flatMap(r => [r.photo_id, r.custodian_sig_id]));
    $("#mlog").innerHTML = rows.length ? `<div class="tw"><table class="t"><tr><th>In</th><th>Out</th><th>Component</th><th>Purpose</th><th>Custodian</th><th>Signature</th><th>Approved by</th><th>Witness</th><th>Logged by</th><th></th></tr>
      ${rows.map(m => `<tr><td class="nowrap">${fmtDT(m.time_in)}</td><td class="nowrap">${m.time_out ? fmtDT(m.time_out) : `<span class="badge b-wait">open</span>`}</td>
        <td>${esc(compName(m.component_id))}</td><td>${esc(m.purpose)}</td><td>${esc(m.custodian)}</td>
        <td>${m.custodian_sig_id && photoCache[m.custodian_sig_id] ? `<img src="${photoCache[m.custodian_sig_id]}" alt="signature" style="height:30px;background:#fff">` : ""}</td><td>${esc(m.approver_name || "")}</td>
        <td>${esc(m.witness_name)} ${m.witness_confirmed_at ? `<span class="badge b-ok">✔ ${fmtT(m.witness_confirmed_at)}</span>` : `<span class="badge b-wait">⏳</span>`}</td>
        <td>${esc(personName(m.created_by))}</td><td>${m.photo_id && photoCache[m.photo_id] ? `<a href="#" data-ph="${m.photo_id}" title="Photo">✱</a>` : ""}</td></tr>`).join("")}</table></div>`
      : `<div class="card muted">No entries in this period.</div>`;
    $$("[data-ph]").forEach(a => a.onclick = e => { e.preventDefault(); showImg(photoCache[a.dataset.ph]); });
  };
  $("#lf1").onchange = loadLog; $("#lf2").onchange = loadLog;
  await loadLog();
  $("#mcsv").onclick = () => csvDownload(`MFA-log-${S.site}.csv`, rows.map(m => ({
    time_in: fmtDT(m.time_in), time_out: fmtDT(m.time_out), component: compName(m.component_id), purpose: m.purpose,
    custodian: m.custodian, approved_by: m.approver_name || "", witness: m.witness_name, witness_confirmed: fmtDT(m.witness_confirmed_at), logged_by: personName(m.created_by)
  })));
  $("#mprt").onclick = () => printHTML(`<h1>${esc(BRAND())} — Key Operation Log & Safe Register (MFA)</h1>
    <div class="meta">Site: <b>${esc(siteName(S.site))}</b> · Period ${esc($("#lf1").value)} to ${esc($("#lf2").value)}</div>
    <table><tr><th>Entrance</th><th>Exit</th><th>Key component</th><th>Purpose</th><th>Custodian</th><th>Custodian signature</th><th>Approved by</th><th>Witness (DC)</th><th>Witness confirmed</th></tr>
    ${rows.length ? rows.map(m => `<tr><td>${fmtDT(m.time_in)}</td><td>${fmtDT(m.time_out)}</td><td>${esc(compName(m.component_id))}</td><td>${esc(m.purpose)}</td>
      <td>${esc(m.custodian)}</td><td>${m.custodian_sig_id && photoCache[m.custodian_sig_id] ? `<img src="${photoCache[m.custodian_sig_id]}" style="height:34px">` : ""}</td><td>${esc(m.approver_name || "")}</td>
      <td>${esc(m.witness_name)}</td><td>${fmtDT(m.witness_confirmed_at) || "PENDING"}</td></tr>`).join("")
      : `<tr><td colspan="9" style="height:28px"></td></tr>`.repeat(8)}</table>
    <p style="margin-top:14px">Printed ${fmtDT(new Date())} by ${esc(S.me.full_name)}</p>`);

  // register
  const reg = () => {
    $("#mreg").innerHTML = `<div class="tw"><table class="t"><tr><th>System</th><th>Component</th><th>Custodian</th><th>Alternate</th><th>Site</th><th>Status</th>${isAdmin() ? "<th></th>" : ""}</tr>
      ${comps.map(c => `<tr><td>${esc(c.system)}</td><td>${esc(c.component)}</td><td>${esc(c.custodian)}</td><td>${esc(c.alternate || "")}</td><td>${esc(c.site || "All")}</td>
        <td>${c.active ? `<span class="badge b-ok">active</span>` : `<span class="badge b-gray">retired</span>`}</td>
        ${isAdmin() ? `<td><button class="btn sm" data-ec="${c.id}">Edit</button></td>` : ""}</tr>`).join("")}</table></div>
      ${isAdmin() ? `<div style="margin-top:8px"><button class="btn sm" data-ec="0">＋ Add component</button></div>` : `<div class="small muted" style="margin-top:6px">Only admins change the register.</div>`}`;
    $$("[data-ec]").forEach(b => b.onclick = () => editComp(+b.dataset.ec ? C[+b.dataset.ec] : null));
  };
  reg();
}
function editComp(c) {
  const m = modal(`<h2 style="margin-top:0">${c ? "Edit" : "Add"} key component</h2><form id="cf"><div class="grid2">
    <label class="f">System<input type="text" id="cs" list="csl" value="${esc(c ? c.system : "")}" required><datalist id="csl">${["ATM", "EBC", "ZMK", "VISA", "Mastercard", "POS", "LMK"].map(x => `<option>${x}</option>`).join("")}</datalist></label>
    <label class="f">Component<input type="text" id="cc" value="${esc(c ? c.component : "Component 1")}" required></label>
    <label class="f">Custodian<input type="text" id="ccu" value="${esc(c ? c.custodian : "")}" required></label>
    <label class="f">Alternate custodian<input type="text" id="ca" value="${esc(c ? c.alternate || "" : "")}"></label>
    <label class="f">Site<select id="cst">${siteOptions(c ? c.site : "", true).replace("All sites", "All sites")}</select></label>
    <label class="f">Status<select id="cac"><option value="1">active</option><option value="0" ${c && !c.active ? "selected" : ""}>retired</option></select></label>
    </div><div class="row"><div class="grow"></div><button class="btn pri">Save</button></div></form>`);
  $("#cf", m).onsubmit = async e => {
    e.preventDefault();
    const row = { system: $("#cs").value.trim(), component: $("#cc").value.trim(), custodian: $("#ccu").value.trim(), alternate: $("#ca").value.trim() || null, site: $("#cst").value || null, active: $("#cac").value === "1" };
    if (c) await q(sb.from("mfa_components").update(row).eq("id", c.id)); else await q(sb.from("mfa_components").insert(row));
    toast("Saved"); closeModal(); route();
  };
}

/* ---------------- RACKS ---------------- */
async function viewRacks() {
  if (needSite("Rack population")) return;
  const racks = await q(sb.from("rack_usage").select("*").eq("site", S.site).order("name"));
  const act = racks.filter(r => r.active);
  const uT = act.reduce((a, r) => a + r.u_total, 0), uU = act.reduce((a, r) => a + r.used_u, 0);
  const kC = act.reduce((a, r) => a + (+r.kw_cap || 0), 0), kU = act.reduce((a, r) => a + (+r.kw_used || 0), 0);
  const bar = (p) => `<div class="bar ${p > 90 ? "b" : p > 75 ? "w" : ""}"><i style="width:${Math.min(100, p)}%"></i></div>`;
  $("#view").innerHTML = `<h1>Rack population — ${esc(siteName(S.site))}</h1>
    <div class="tiles"><div class="tile"><div class="v">${act.length}</div><div class="l">Racks</div></div>
      <div class="tile"><div class="v">${uT ? Math.round(uU / uT * 100) : 0}%</div><div class="l">Space used · ${uU}/${uT} U</div></div>
      <div class="tile"><div class="v">${kC ? Math.round(kU / kC * 100) : 0}%</div><div class="l">Power planned · ${kU.toFixed(1)}/${kC} kW</div></div>
      <div class="tile"><div class="v">${act.reduce((a, r) => a + r.devices, 0)}</div><div class="l">Devices</div></div></div>
    <div class="row" style="margin:14px 0">${isAdmin() ? `<button class="btn acc" id="addr">＋ Add rack</button>` : ""}<div class="grow"></div>
      <input type="text" id="rf" placeholder="Search rack / row / owner"><button class="btn sm" id="rcsv">⬇ Devices CSV</button></div>
    <div class="cards" id="rgrid">${racks.map(r => {
      const up = r.u_total ? Math.round(r.used_u / r.u_total * 100) : 0, kp = r.kw_cap ? Math.round(r.kw_used / r.kw_cap * 100) : 0;
      return `<div class="card rk" data-rack="${r.id}" data-s="${esc((r.name + " " + (r.row_name || "") + " " + (r.owner || "") + " " + r.room).toLowerCase())}">
        <div class="row"><b>${esc(r.name)}</b>${r.active ? "" : `<span class="badge b-gray">inactive</span>`}<div class="grow"></div><span class="small muted">${esc(r.room)}${r.row_name ? " · row " + esc(r.row_name) : ""}</span></div>
        <div class="small" style="margin-top:6px">Space ${r.used_u}/${r.u_total} U (${up}%)</div>${bar(up)}
        <div class="small">Power ${(+r.kw_used).toFixed(1)}${r.kw_cap ? "/" + r.kw_cap : ""} kW${r.kw_cap ? ` (${kp}%)` : ""}</div>${r.kw_cap ? bar(kp) : `<div class="bar"><i style="width:0"></i></div>`}
        <div class="small muted">${r.devices} devices${r.owner ? " · " + esc(r.owner) : ""}</div></div>`;
    }).join("") || `<div class="card muted">No racks yet.${isAdmin() ? " Add the first one." : ""}</div>`}</div>`;
  $$("[data-rack]").forEach(c => c.onclick = () => location.hash = "rack/" + c.dataset.rack);
  $("#rf").oninput = e => { const v = e.target.value.toLowerCase(); $$("[data-rack]").forEach(c => c.classList.toggle("hide", !c.dataset.s.includes(v))); };
  const add = $("#addr"); if (add) add.onclick = () => editRack(null);
  $("#rcsv").onclick = async () => {
    const ids = racks.map(r => r.id); if (!ids.length) return toast("Nothing to export");
    const devs = await q(sb.from("rack_devices").select("*").in("rack_id", ids).order("rack_id").order("u_start"));
    const RN = {}; racks.forEach(r => RN[r.id] = r.name);
    csvDownload(`Rack-population-${S.site}.csv`, devs.map(d => ({ site: S.site, rack: RN[d.rack_id], u_start: d.u_start, u_end: d.u_start + d.u_size - 1, name: d.name, kind: d.kind, kw: d.kw, weight_kg: d.weight_kg, owner: d.owner, serial: d.serial, installed_on: d.installed_on })));
  };
}
function editRack(r) {
  const m = modal(`<h2 style="margin-top:0">${r ? "Edit rack " + esc(r.name) : "Add rack"}</h2><form id="rkf"><div class="grid2">
    <label class="f">Rack name<input type="text" id="rn" value="${esc(r ? r.name : "")}" required></label>
    <label class="f">Room<input type="text" id="rr" value="${esc(r ? r.room : "White space")}"></label>
    <label class="f">Row<input type="text" id="rw" value="${esc(r ? r.row_name || "" : "")}"></label>
    <label class="f">Height (U)<input type="number" id="ru" min="1" max="60" value="${r ? r.u_total : 42}"></label>
    <label class="f">Power capacity (kW)<input type="number" id="rk" step="any" value="${r && r.kw_cap !== null ? r.kw_cap : ""}"></label>
    <label class="f">Weight capacity (kg)<input type="number" id="rwt" step="any" value="${r && r.weight_cap_kg !== null ? r.weight_cap_kg : ""}"></label>
    <label class="f">Owner / business<input type="text" id="ro" value="${esc(r ? r.owner || "" : "")}"></label>
    <label class="f">Status<select id="ra"><option value="1">active</option><option value="0" ${r && !r.active ? "selected" : ""}>inactive</option></select></label>
    </div><label class="f">Note<input type="text" id="rnote" value="${esc(r ? r.note || "" : "")}"></label>
    <div class="row">${r ? `<button type="button" class="btn danger" id="rdel">Delete rack</button>` : ""}<div class="grow"></div><button class="btn pri">Save</button></div></form>`);
  $("#rkf", m).onsubmit = async e => {
    e.preventDefault();
    const row = { site: r ? r.site : S.site, name: $("#rn").value.trim(), room: $("#rr").value.trim() || "White space", row_name: $("#rw").value.trim() || null, u_total: +$("#ru").value || 42, kw_cap: num($("#rk").value), weight_cap_kg: num($("#rwt").value), owner: $("#ro").value.trim() || null, active: $("#ra").value === "1", note: $("#rnote").value.trim() || null };
    if (r) await q(sb.from("racks").update(row).eq("id", r.id)); else await q(sb.from("racks").insert(row));
    toast("Saved"); closeModal(); route();
  };
  const d = $("#rdel"); if (d) d.onclick = async () => {
    if (!confirm(`Delete rack ${r.name} and all its devices?`)) return;
    await q(sb.from("racks").delete().eq("id", r.id)); closeModal(); location.hash = "racks";
  };
}
async function viewRack(id) {
  id = +id;
  const [rk, devs] = await Promise.all([q(sb.from("rack_usage").select("*").eq("id", id).maybeSingle()),
    q(sb.from("rack_devices").select("*").eq("rack_id", id).order("u_start", { ascending: false }))]);
  if (!rk) { $("#view").innerHTML = `<div class="card">Rack not found.</div>`; return; }
  const at = {}; devs.forEach(d => { for (let u = d.u_start; u < d.u_start + d.u_size; u++) at[u] = d; });
  let cells = "";
  for (let u = rk.u_total; u >= 1; u--) {
    const d = at[u];
    if (d && d.u_start + d.u_size - 1 === u) {
      cells += `<div class="u" style="grid-row:span ${d.u_size};height:${22 * d.u_size}px;line-height:${22 * d.u_size}px">${u}</div>
        <div class="dev k-${d.kind}" style="grid-row:span ${d.u_size};height:${22 * d.u_size - 2}px" data-dev="${d.id}" title="${esc(d.name)}"><span>${esc(d.name)}</span><span style="opacity:.8;font-weight:400">${d.kw ? d.kw + " kW" : ""}</span></div>`;
    } else if (!d) cells += `<div class="u">${u}</div><div class="slot" data-u="${u}" title="Free U${u}"></div>`;
  }
  const up = rk.u_total ? Math.round(rk.used_u / rk.u_total * 100) : 0;
  $("#view").innerHTML = `<div class="row"><a href="#racks" class="btn sm">← Racks</a><div class="grow"></div>
      ${isAdmin() ? `<button class="btn sm" id="er">Edit rack</button>` : ""}<button class="btn sm" id="pr">🖨 Print</button></div>
    <h1 style="margin-top:12px">Rack ${esc(rk.name)} <span class="muted small">${esc(rk.site)} · ${esc(rk.room)}${rk.row_name ? " · row " + esc(rk.row_name) : ""}</span></h1>
    <div class="tiles"><div class="tile"><div class="v">${rk.used_u}/${rk.u_total}</div><div class="l">U used (${up}%) · ${rk.u_total - rk.used_u} free</div></div>
      <div class="tile ${rk.kw_cap && rk.kw_used > rk.kw_cap * 0.9 ? "bad" : ""}"><div class="v">${(+rk.kw_used).toFixed(1)}${rk.kw_cap ? "/" + rk.kw_cap : ""}</div><div class="l">kW planned</div></div>
      <div class="tile ${rk.weight_cap_kg && rk.weight_used > rk.weight_cap_kg ? "bad" : ""}"><div class="v">${Math.round(rk.weight_used)}${rk.weight_cap_kg ? "/" + rk.weight_cap_kg : ""}</div><div class="l">kg</div></div>
      <div class="tile"><div class="v">${rk.devices}</div><div class="l">Devices</div></div></div>
    <div class="row" style="align-items:flex-start;margin-top:16px;gap:20px">
      <div><div class="small muted" style="margin-bottom:6px">${canEdit() ? "Tap a free U to add a device, tap a device to edit." : "Front view"}</div><div class="elev">${cells}</div></div>
      <div class="grow" style="min-width:280px"><div class="tw"><table class="t"><tr><th>U</th><th>Device</th><th>Type</th><th>kW</th><th>Owner</th><th>Serial</th></tr>
        ${devs.map(d => `<tr class="click" data-dev="${d.id}"><td class="nowrap">${d.u_start}${d.u_size > 1 ? "–" + (d.u_start + d.u_size - 1) : ""}</td><td>${esc(d.name)}</td><td>${esc(d.kind)}</td><td>${d.kw}</td><td>${esc(d.owner || "")}</td><td>${esc(d.serial || "")}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">Empty rack</td></tr>`}
      </table></div>${canEdit() ? `<div style="margin-top:8px"><button class="btn acc sm" id="ad">＋ Add device</button></div>` : ""}</div></div>`;
  const D = {}; devs.forEach(d => D[d.id] = d);
  const free = u => !at[u];
  if (canEdit()) {
    $$("[data-u]").forEach(s => s.onclick = () => editDevice(rk, null, +s.dataset.u));
    $$("[data-dev]").forEach(s => s.onclick = () => editDevice(rk, D[s.dataset.dev]));
    $("#ad").onclick = () => { let u = 1; while (u <= rk.u_total && !free(u)) u++; editDevice(rk, null, u <= rk.u_total ? u : 1); };
  }
  const er = $("#er"); if (er) er.onclick = () => editRack(rk);
  $("#pr").onclick = () => printHTML(`<h1>Rack ${esc(rk.name)} — ${esc(siteName(rk.site))}</h1>
    <div class="meta">${esc(rk.room)}${rk.row_name ? " · row " + esc(rk.row_name) : ""} · ${rk.used_u}/${rk.u_total} U · ${(+rk.kw_used).toFixed(1)}${rk.kw_cap ? "/" + rk.kw_cap : ""} kW</div>
    <table><tr><th>U</th><th>Device</th><th>Type</th><th>kW</th><th>kg</th><th>Owner</th><th>Serial</th><th>Installed</th></tr>
    ${devs.map(d => `<tr><td>${d.u_start}${d.u_size > 1 ? "–" + (d.u_start + d.u_size - 1) : ""}</td><td>${esc(d.name)}</td><td>${esc(d.kind)}</td><td>${d.kw}</td><td>${d.weight_kg ?? ""}</td><td>${esc(d.owner || "")}</td><td>${esc(d.serial || "")}</td><td>${esc(d.installed_on || "")}</td></tr>`).join("")}</table>
    <p>Printed ${fmtDT(new Date())} by ${esc(S.me.full_name)}</p>`);
}
function editDevice(rk, d, u) {
  const m = modal(`<h2 style="margin-top:0">${d ? "Edit device" : "Add device"} — rack ${esc(rk.name)}</h2><form id="df"><div class="grid2">
    <label class="f">Device name<input type="text" id="dn" value="${esc(d ? d.name : "")}" required></label>
    <label class="f">Type<select id="dk">${KINDS.map(k => `<option ${d && d.kind === k ? "selected" : ""}>${k}</option>`).join("")}</select></label>
    <label class="f">Bottom U<input type="number" id="du" min="1" max="${rk.u_total}" value="${d ? d.u_start : u || 1}" required></label>
    <label class="f">Height (U)<input type="number" id="ds" min="1" max="20" value="${d ? d.u_size : 1}" required></label>
    <label class="f">Power (kW)<input type="number" id="dw" step="any" min="0" value="${d ? d.kw : ""}"></label>
    <label class="f">Weight (kg)<input type="number" id="dkg" step="any" value="${d && d.weight_kg !== null ? d.weight_kg : ""}"></label>
    <label class="f">Owner / application<input type="text" id="do" value="${esc(d ? d.owner || "" : "")}"></label>
    <label class="f">Serial<input type="text" id="dsr" value="${esc(d ? d.serial || "" : "")}"></label>
    <label class="f">Installed on<input type="date" id="di" value="${d ? d.installed_on || "" : dayStr()}"></label>
    </div><label class="f">Note<input type="text" id="dno" value="${esc(d ? d.note || "" : "")}"></label>
    <div class="row">${d ? `<button type="button" class="btn danger" id="ddel">Remove from rack</button>` : ""}<div class="grow"></div><button class="btn pri">Save</button></div></form>`);
  $("#df", m).onsubmit = async e => {
    e.preventDefault();
    const row = { rack_id: rk.id, name: $("#dn").value.trim(), kind: $("#dk").value, u_start: +$("#du").value, u_size: +$("#ds").value, kw: num($("#dw").value) || 0, weight_kg: num($("#dkg").value), owner: $("#do").value.trim() || null, serial: $("#dsr").value.trim() || null, installed_on: $("#di").value || null, note: $("#dno").value.trim() || null };
    if (d) await q(sb.from("rack_devices").update(row).eq("id", d.id)); else await q(sb.from("rack_devices").insert(row));
    toast("Saved"); closeModal(); route();
  };
  const del = $("#ddel"); if (del) del.onclick = async () => {
    if (!confirm(`Remove ${d.name} from the rack?`)) return;
    await q(sb.from("rack_devices").delete().eq("id", d.id)); closeModal(); route();
  };
}

/* ---------------- ISSUES ---------------- */
const IF = { status: "active", sev: "", source: "" };
async function viewIssues() {
  let qi = sb.from("issues").select("*").order("opened_at", { ascending: false }).limit(500);
  if (S.site) qi = qi.eq("site", S.site);
  if (IF.status === "active") qi = qi.neq("status", "closed"); else if (IF.status) qi = qi.eq("status", IF.status);
  if (IF.source) qi = qi.eq("source", IF.source);
  const all = await q(qi);
  const list = all.filter(i => !IF.sev || i.severity === IF.sev)
    .sort((a, b) => (a.status === "closed") - (b.status === "closed") || SEV.indexOf(a.severity) - SEV.indexOf(b.severity) || new Date(b.opened_at) - new Date(a.opened_at));
  const c = s => all.filter(i => i.severity === s && i.status !== "closed").length;
  const old = all.filter(i => i.status !== "closed" && Date.now() - new Date(i.opened_at) > 7 * 864e5).length;
  $("#view").innerHTML = `<h1>Issues — ${esc(siteName(S.site))}</h1>
    <div class="tiles">${SEV.map(s => `<div class="tile click ${IF.sev === s ? "on" : ""} ${s === "critical" || s === "high" ? (c(s) ? "bad" : "good") : ""}" data-sev="${s}" style="${IF.sev === s ? "border-color:var(--info)" : ""}"><div class="v">${c(s)}</div><div class="l">${s[0].toUpperCase() + s.slice(1)} open</div></div>`).join("")}
      <div class="tile ${old ? "warn" : ""}"><div class="v">${old}</div><div class="l">Open more than 7 days</div></div></div>
    <div class="row" style="margin:14px 0">
      <select id="fs"><option value="active">Open + in progress</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="closed">Closed</option><option value="">All</option></select>
      <select id="fo"><option value="">All sources</option><option value="checklist">Checklist</option><option value="mfa">MFA</option><option value="rack">Racks</option><option value="manual">Manual</option></select>
      ${IF.sev ? `<button class="btn sm" id="fx">✕ ${esc(IF.sev)}</button>` : ""}
      <div class="grow"></div><button class="btn sm" id="icsv">⬇ CSV</button>${canEdit() ? `<button class="btn acc" id="ni">＋ Report issue</button>` : ""}</div>
    ${list.length ? `<div class="tw"><table class="t"><tr><th>#</th><th>Severity</th><th>Issue</th><th>Site</th><th>Source</th><th>Owner</th><th>Opened</th><th>Status</th></tr>
      ${list.map(i => `<tr class="click" data-issue="${i.id}"><td>${i.id}</td><td>${sevBadge(i.severity)}</td><td>${esc(i.title)}${i.photo_id ? " 📷" : ""}</td><td>${esc(i.site)}</td>
        <td>${esc(i.source)}</td><td>${esc(i.owner || "")}</td><td class="nowrap">${fmtDT(i.opened_at)}<br><span class="small muted">${i.status === "closed" ? "closed after " + age(new Date(Date.now() - (new Date(i.closed_at) - new Date(i.opened_at)))) : age(i.opened_at) + " ago"}</span></td>
        <td>${statusBadge(i.status)}</td></tr>`).join("")}</table></div>`
      : `<div class="card muted">No issues match.</div>`}`;
  $("#fs").value = IF.status; $("#fo").value = IF.source;
  $("#fs").onchange = e => { IF.status = e.target.value; route(); };
  $("#fo").onchange = e => { IF.source = e.target.value; route(); };
  $$("[data-sev]").forEach(t => t.onclick = () => { IF.sev = IF.sev === t.dataset.sev ? "" : t.dataset.sev; route(); });
  const fx = $("#fx"); if (fx) fx.onclick = () => { IF.sev = ""; route(); };
  $$("[data-issue]").forEach(r => r.onclick = () => openIssue(+r.dataset.issue));
  const ni = $("#ni"); if (ni) ni.onclick = () => openIssue(0);
  $("#icsv").onclick = () => csvDownload(`Issues-${S.site || "all"}.csv`, list.map(i => ({ id: i.id, site: i.site, severity: i.severity, status: i.status, source: i.source, title: i.title, detail: i.detail, owner: i.owner, opened: fmtDT(i.opened_at), closed: fmtDT(i.closed_at), resolution: i.resolution })));
}
async function openIssue(id) {
  const i = id ? await q(sb.from("issues").select("*").eq("id", id).maybeSingle()) : { site: S.site || (S.sites[0] || {}).id, severity: "medium", status: "open", source: "manual" };
  if (!i) return toast("Issue not found", true);
  if (i.photo_id) await loadPhotos([i.photo_id]);
  const ro = !canEdit();
  let photoId = i.photo_id || null;
  const m = modal(`<h2 style="margin-top:0">${id ? `Issue #${id}` : "Report an issue"}</h2>
    ${id ? `<div class="muted small" style="margin-bottom:10px">${esc(i.source)} · opened ${fmtDT(i.opened_at)} by ${esc(personName(i.opened_by) || "system")}${i.closed_at ? " · closed " + fmtDT(i.closed_at) : ""}</div>` : ""}
    <form id="isf"><label class="f">Title<input type="text" id="it" value="${esc(i.title || "")}" required ${ro ? "disabled" : ""}></label>
    <div class="grid2">
      <label class="f">Site<select id="is" ${ro || id ? "disabled" : ""}>${siteOptions(i.site)}</select></label>
      <label class="f">Severity<select id="iv" ${ro ? "disabled" : ""}>${SEV.map(s => `<option ${s === i.severity ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      <label class="f">Status<select id="ist" ${ro ? "disabled" : ""}>${["open", "in_progress", "closed"].map(s => `<option value="${s}" ${s === i.status ? "selected" : ""}>${s.replace("_", " ")}</option>`).join("")}</select></label>
      <label class="f">Owner<input type="text" id="io" list="iol" value="${esc(i.owner || "")}" ${ro ? "disabled" : ""}><datalist id="iol">${S.people.filter(p => p.active).map(p => `<option>${esc(p.full_name)}</option>`).join("")}</datalist></label>
    </div>
    <label class="f">Details<textarea id="id" ${ro ? "disabled" : ""}>${esc(i.detail || "")}</textarea></label>
    <label class="f">Resolution / action taken<textarea id="ir" ${ro ? "disabled" : ""}>${esc(i.resolution || "")}</textarea></label>
    <div class="row"><span id="iph">${photoId && photoCache[photoId] ? `<img class="thumb" src="${photoCache[photoId]}" alt="">` : ""}</span>
      ${ro ? "" : camButton('id="icam"')}<div class="grow"></div>${id && isAdmin() ? `<button type="button" class="btn danger" id="idel">🗑 Delete</button>` : ""}${ro ? "" : `<button class="btn pri">Save</button>`}</div></form>`);
  const idel = $("#idel");
  if (idel) idel.onclick = async () => {
    const why = prompt(`Delete issue #${id}? The DC Manager is notified.\nWrite the reason:`);
    if (why === null) return;
    if (!why.trim()) return toast("Write the reason", true);
    const r = await q(sb.rpc("delete_issue", { p_id: id, p_reason: why.trim() }));
    const msg = `${BRAND()} — issue #${id} deleted by ${S.me.full_name}\n${i.site} · ${i.severity} · ${i.title}\nReason: ${why.trim()}`;
    modal(`<h2 style="margin-top:0">Issue #${id} deleted</h2><p>It is kept in the deleted-issues bin and the DC Manager got a notification in the portal.</p>
      ${r.managers.length ? `<div class="small muted" style="margin-bottom:6px">Also tell them on WhatsApp:</div><div class="row">${r.managers.map(m => `<a class="btn sm pri" target="_blank" rel="noopener" href="https://wa.me/${esc(m.phone)}?text=${encodeURIComponent(msg)}">💬 ${esc(m.name)}</a>`).join("")}</div>` : ""}
      <div class="row" style="margin-top:12px"><button class="btn" data-close>Done</button></div>`);
    route();
  };
  const bindImg = () => { const im = $("#iph img"); if (im) im.onclick = () => showImg(im.src); };
  bindImg();
  const cam = $("#icam");
  if (cam) cam.onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const p = await savePhoto(f, "issue", `${$("#is").value} · issue`); photoId = p.id; photoCache[p.id] = p.data;
    $("#iph").innerHTML = `<img class="thumb" src="${p.data}" alt="">`; bindImg();
  };
  $("#isf", m).onsubmit = async e => {
    e.preventDefault();
    const row = { title: $("#it").value.trim(), severity: $("#iv").value, status: $("#ist").value, owner: $("#io").value.trim() || null, detail: $("#id").value.trim() || null, resolution: $("#ir").value.trim() || null, photo_id: photoId };
    if (row.status === "closed" && !row.resolution) return toast("Write the resolution before closing", true);
    if (id) await q(sb.from("issues").update(row).eq("id", id));
    else await q(sb.from("issues").insert({ ...row, site: $("#is").value, source: "manual", opened_by: S.user.id }));
    toast("Saved"); closeModal(); route();
  };
}

/* ---------------- CHANGE MANAGEMENT ---------------- */
const CM_ROLES = { site_lead: "Site Lead / Team Head", deputy: "Deputy Manager", manager: "DC Manager" };
const CM_RANK = { "": 0, site_lead: 1, deputy: 2, manager: 3 };
const CTYPES = { standard: "Standard — routine work with a proven method", normal: "Normal", emergency: "Emergency — urgent fix to restore or protect service" };
const CCATS = ["Electrical", "Mechanical / cooling", "Fire protection", "Security / access", "Building / civil", "IT / network", "Monitoring / BMS / DCIM", "Other"];
const CST = { draft: "Draft", pending: "Waiting for approval", approved: "Approved", rejected: "Rejected", in_progress: "In progress", completed: "Done — waiting review", closed: "Closed", cancelled: "Cancelled" };
const COUT = { successful: "Successful", rolled_back: "Rolled back", partial: "Partly done" };
const CFIN = ["closed", "rejected", "cancelled"];
const chgNo = id => "CHG-" + String(id).padStart(5, "0");
const myRank = () => CM_RANK[(S.me && S.me.cm_role) || ""] || 0;
const roleName = r => CM_ROLES[r] || r;
const chgBadge = s => `<span class="badge c-${s}">${esc(CST[s] || s)}</span>`;
const nextStep = c => c.status === "pending" ? c.steps[c.step] : null;
const canApprove = c => c.status === "pending" && myRank() >= CM_RANK[nextStep(c)] && c.requested_by !== S.user.id;
const canReview = c => c.status === "completed" && (isAdmin() || (myRank() >= 2 && c.requested_by !== S.user.id));
const isMine = c => c.requested_by === S.user.id;
function cairoInput(t) {   // timestamp -> "YYYY-MM-DDTHH:MM" in Cairo time
  if (!t) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function cairoISO(v) {     // "YYYY-MM-DDTHH:MM" typed in Cairo time -> ISO
  if (!v) return null;
  const guess = new Date(v + ":00Z");
  const off = new Date(guess.toLocaleString("en-US", { timeZone: TZ })) - new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - off).toISOString();
}
let CMX = null;
async function loadMatrix() { if (!CMX) CMX = await q(sb.from("change_matrix").select("*")); return CMX; }
function stepsFor(ctype, risk) { const r = (CMX || []).find(m => m.ctype === ctype && m.risk === risk); return r ? r.steps : []; }

const CF = { status: "active" };
async function viewChanges(arg) {
  if (arg) return viewChange(arg);
  let qc = sb.from("changes").select("id,site,title,ctype,risk,category,status,steps,step,planned_start,planned_end,requested_by,requester_name,outcome").order("id", { ascending: false }).limit(500);
  if (S.site) qc = qc.eq("site", S.site);
  const all = await q(qc);
  const list = all.filter(c => CF.status === "active" ? !CFIN.includes(c.status) : CF.status === "mine" ? canApprove(c) : CF.status === "done" ? CFIN.includes(c.status) : true)
    .sort((a, b) => (CFIN.includes(a.status) - CFIN.includes(b.status)) || (new Date(a.planned_start || 0) - new Date(b.planned_start || 0)));
  const n = s => all.filter(c => c.status === s).length;
  const mine = all.filter(canApprove).length;
  const soon = all.filter(c => c.status === "approved" && c.planned_start && new Date(c.planned_start) - Date.now() < 7 * 864e5).length;
  $("#view").innerHTML = `<h1>Change management — ${esc(siteName(S.site))}</h1>
    <div class="tiles">
      <div class="tile click ${mine ? "bad" : ""}" data-cf="mine"><div class="v">${mine}</div><div class="l">Waiting for <b>your</b> approval${S.me.cm_role ? "" : " (you are not an approver)"}</div></div>
      <div class="tile ${n("pending") ? "warn" : ""}"><div class="v">${n("pending")}</div><div class="l">Waiting for approval</div></div>
      <div class="tile"><div class="v">${n("approved")}</div><div class="l">Approved · ${soon} in the next 7 days</div></div>
      <div class="tile ${n("in_progress") ? "warn" : ""}"><div class="v">${n("in_progress")}</div><div class="l">Work in progress</div></div>
      <div class="tile ${n("completed") ? "warn" : ""}"><div class="v">${n("completed")}</div><div class="l">Done — waiting review</div></div>
    </div>
    <div class="row" style="margin:14px 0">
      <select id="cfs"><option value="active">Open changes</option><option value="mine">Waiting for my approval</option><option value="done">Closed / rejected / cancelled</option><option value="all">All</option></select>
      <div class="grow"></div><button class="btn sm" id="ccsv">⬇ CSV</button>${canEdit() ? `<button class="btn acc" id="nc">＋ New change request</button>` : ""}</div>
    ${list.length ? `<div class="tw"><table class="t"><tr><th>No.</th><th>Change</th><th>Site</th><th>Type</th><th>Risk</th><th>Planned window</th><th>Status</th><th>Next approval</th></tr>
      ${list.map(c => `<tr class="click" data-chg="${c.id}"><td class="nowrap">${chgNo(c.id)}</td><td>${esc(c.title)}<br><span class="small muted">${esc(c.category)} · by ${esc(c.requester_name || "")}</span></td><td>${esc(c.site)}</td>
        <td>${c.ctype === "emergency" ? `<span class="badge b-critical">emergency</span>` : esc(c.ctype)}</td><td>${sevBadge(c.risk)}</td>
        <td class="nowrap small">${fmtDT(c.planned_start)}<br>→ ${fmtDT(c.planned_end)}</td><td>${chgBadge(c.status)}${c.outcome && c.outcome !== "successful" ? `<br><span class="small" style="color:var(--bad)">${esc(COUT[c.outcome])}</span>` : ""}</td>
        <td class="small">${c.status === "pending" ? `${esc(roleName(nextStep(c)))} <span class="muted">(${c.step + 1}/${c.steps.length})</span>${canApprove(c) ? ` <span class="badge b-high">you</span>` : ""}` : ""}</td></tr>`).join("")}</table></div>`
      : `<div class="card muted">No change requests here.${canEdit() ? ` <a href="#changes/new">Raise one</a>` : ""}</div>`}`;
  $("#cfs").value = CF.status;
  $("#cfs").onchange = e => { CF.status = e.target.value; route(); };
  $$("[data-cf]").forEach(t => t.onclick = () => { CF.status = t.dataset.cf; route(); });
  $$("[data-chg]").forEach(r => r.onclick = () => location.hash = "changes/" + r.dataset.chg);
  const nc = $("#nc"); if (nc) nc.onclick = () => location.hash = "changes/new";
  $("#ccsv").onclick = () => csvDownload(`Changes-${S.site || "all"}.csv`, list.map(c => ({ no: chgNo(c.id), site: c.site, title: c.title, type: c.ctype, risk: c.risk, category: c.category, status: CST[c.status], outcome: c.outcome || "", start: fmtDT(c.planned_start), end: fmtDT(c.planned_end), requester: c.requester_name })));
}

// Who signed which step: an approval entry covers every step up to the signer's role
function stepSigners(c, log) {
  const since = c.submitted_at ? new Date(c.submitted_at) : 0;
  const ok = log.filter(l => l.action === "approved" && new Date(l.at) >= since);
  return c.steps.map((r, i) => {
    if (i >= c.step) return null;
    return ok.find(l => CM_RANK[l.role] >= CM_RANK[r]) || null;
  });
}
function approvalTrack(c, log) {
  const steps = c.status === "draft" ? stepsFor(c.ctype, c.risk) : c.steps;
  if (!steps.length) return `<div class="small muted">No approval step is set for this type and risk.</div>`;
  const sig = c.status === "draft" ? [] : stepSigners(c, log);
  return `<div class="track">${steps.map((r, i) => {
    const s = sig[i];
    const cur = c.status === "pending" && i === c.step;
    const cls = s ? "done" : cur ? "cur" : (c.status === "rejected" && i === c.step) ? "rej" : "";
    return `<div class="stp ${cls}"><div class="n">${s ? "✓" : c.status === "rejected" && i === c.step ? "✕" : i + 1}</div><div><b>${esc(roleName(r))}</b><br>
      <span class="small muted">${s ? `${esc(s.by_name || "")} · ${fmtDT(s.at)}` : cur ? "waiting" : c.status === "draft" ? "required" : ""}</span></div></div>`;
  }).join("")}</div>`;
}
function approverContacts(c) {
  const need = nextStep(c); if (!need) return [];
  return S.people.filter(p => p.active && p.phone && CM_RANK[p.cm_role || ""] >= CM_RANK[need] && p.id !== c.requested_by)
    .sort((a, b) => CM_RANK[a.cm_role] - CM_RANK[b.cm_role]);
}
function waApprove(c, p) {
  const url = PORTAL_URL + "#changes/" + c.id;
  const msg = `${BRAND()} — change ${chgNo(c.id)} needs your approval (${roleName(nextStep(c))})\n\n${c.title}\nSite: ${c.site} · ${c.ctype} · risk ${c.risk}\nWindow: ${fmtDT(c.planned_start)} → ${fmtDT(c.planned_end)}\nRequested by: ${c.requester_name}\n\n${url}`;
  return `https://wa.me/${p.phone}?text=${encodeURIComponent(msg)}`;
}

async function viewChange(arg) {
  await loadMatrix();
  const isNew = arg === "new";
  let c, log = [];
  if (isNew) {
    if (!canEdit()) { $("#view").innerHTML = `<div class="card">Only operators and admins can raise a change.</div>`; return; }
    c = { site: S.site || (S.me.site) || (S.sites[0] || {}).id, ctype: "normal", risk: "medium", category: "Electrical", status: "draft", steps: [], step: 0, requested_by: S.user.id, requester_name: S.me.full_name };
  } else {
    [c, log] = await Promise.all([q(sb.from("changes").select("*").eq("id", +arg).maybeSingle()),
      q(sb.from("change_log").select("*").eq("change_id", +arg).order("at"))]);
    if (!c) { $("#view").innerHTML = `<div class="card">Change not found. <a href="#changes">Back to the list</a></div>`; return; }
  }
  const editable = c.status === "draft" && canEdit() && (isMine(c) || isAdmin());
  const dis = editable ? "" : "disabled";
  const ta = (id, label, val, hint, rows = 3) => `<label class="f">${label}${hint ? ` <span class="muted">— ${hint}</span>` : ""}<textarea id="${id}" rows="${rows}" ${dis}>${esc(val || "")}</textarea></label>`;
  const contacts = c.status === "pending" ? approverContacts(c) : [];
  $("#view").innerHTML = `<div class="row" style="margin-bottom:6px"><a href="#changes" class="small">← All changes</a><div class="grow"></div>${isNew ? "" : `<button class="btn sm" id="cprint">🖨 Print</button>`}</div>
    <h1>${isNew ? "New change request" : `${chgNo(c.id)} · ${esc(c.title)}`} ${isNew ? "" : chgBadge(c.status)}</h1>
    ${isNew ? "" : `<div class="small muted" style="margin:-6px 0 12px">Requested by ${esc(c.requester_name || "")} · ${fmtDT(c.created_at)}${c.submitted_at ? " · submitted " + fmtDT(c.submitted_at) : ""}${c.approved_at ? " · approved " + fmtDT(c.approved_at) : ""}${c.started_at ? " · started " + fmtDT(c.started_at) : ""}${c.ended_at ? " · finished " + fmtDT(c.ended_at) : ""}</div>`}

    <div class="card" style="margin-bottom:12px"><h2 style="margin-top:0">Approvals required</h2><div id="ctrack">${approvalTrack(c, log)}</div>
      ${c.status === "pending" && canApprove(c) ? `<div class="appr"><label class="f">Your comment <span class="muted">(required to return or reject)</span><textarea id="dcm" rows="2"></textarea></label>
        <div class="row"><button class="btn ok" data-dec="approved">✓ Approve as ${esc(roleName(S.me.cm_role))}</button><button class="btn" data-dec="returned">↩ Return for changes</button><button class="btn danger" data-dec="rejected">✕ Reject</button></div></div>` : ""}
      ${c.status === "pending" && !canApprove(c) && contacts.length ? `<div class="small muted" style="margin-top:10px">Remind the approver on WhatsApp:</div><div class="row" style="margin-top:4px">${contacts.map(p => `<a class="btn sm" target="_blank" rel="noopener" href="${waApprove(c, p)}">💬 ${esc(p.full_name)} <span class="muted">(${esc(roleName(p.cm_role))})</span></a>`).join("")}</div>` : ""}
      ${c.status === "pending" && !contacts.length ? `<div class="small" style="margin-top:10px;color:var(--bad)">Nobody is set as ${esc(roleName(nextStep(c)))} or above yet — an admin sets approvers in Admin → Users.</div>` : ""}
    </div>

    <form id="cform" class="card" style="margin-bottom:12px"><h2 style="margin-top:0">Request</h2>
      <label class="f">Title<input type="text" id="c_title" value="${esc(c.title || "")}" maxlength="140" required ${dis} placeholder="e.g. Replace UPS-A battery string 2"></label>
      <div class="grid2">
        <label class="f">Site<select id="c_site" ${dis}>${siteOptions(c.site)}</select></label>
        <label class="f">Category<select id="c_cat" ${dis}>${CCATS.map(x => `<option ${x === c.category ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
        <label class="f">Type<select id="c_type" ${dis}>${Object.entries(CTYPES).map(([k, v]) => `<option value="${k}" ${k === c.ctype ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
        <label class="f">Risk<select id="c_risk" ${dis}>${["low", "medium", "high"].map(r => `<option ${r === c.risk ? "selected" : ""}>${r}</option>`).join("")}</select></label>
        <label class="f">Planned start (Cairo time)<input type="datetime-local" id="c_ps" value="${cairoInput(c.planned_start)}" ${dis}></label>
        <label class="f">Planned end<input type="datetime-local" id="c_pe" value="${cairoInput(c.planned_end)}" ${dis}></label>
        <label class="f">Equipment / systems affected<input type="text" id="c_sys" value="${esc(c.systems || "")}" ${dis} placeholder="UPS-A, PDU-3A, CRAC-2 …"></label>
        <label class="f">Vendor / contractor<input type="text" id="c_ven" value="${esc(c.vendor || "")}" ${dis}></label>
      </div>
      <div class="small muted" style="margin:-4px 0 10px">Risk guide — <b>high</b>: redundancy lost or load at risk during the work (e.g. N only, live work on critical power/cooling); <b>medium</b>: redundancy reduced but kept (N+1 → N+1 with one path on bypass); <b>low</b>: no effect on critical load.</div>
      ${ta("c_desc", "What will be done", c.description, "", 3)}
      ${ta("c_why", "Why", c.reason, "reason / benefit", 2)}
      ${ta("c_imp", "Impact during the work", c.impact, "service, redundancy level (N / N+1 / 2N), alarms expected, who is informed", 3)}
      ${ta("c_mop", "Method of procedure (MOP)", c.mop, "numbered steps, isolation / LOTO points, checks after each step", 6)}
      ${ta("c_rb", "Rollback plan", c.rollback, "how to return to normal if a step fails", 3)}
      ${editable ? `<div class="row"><button class="btn pri" id="csave">${isNew ? "Save draft" : "Save"}</button>
        ${isNew ? "" : `<button type="button" class="btn acc" id="csub">Submit for approval</button><div class="grow"></div><button type="button" class="btn danger" id="ccan">Cancel request</button>`}</div>` : ""}
    </form>

    ${!isNew && ["approved", "pending"].includes(c.status) && (isMine(c) || isAdmin()) ? `<div class="row" style="margin-bottom:12px"><button class="btn danger sm" id="ccan">Cancel this change</button></div>` : ""}
    ${!isNew && c.status === "approved" && canEdit() ? `<div class="card" style="margin-bottom:12px"><h2 style="margin-top:0">Implementation</h2>
      <div class="small muted" style="margin-bottom:8px">Start only inside the approved window, with the MOP printed and isolations agreed with the shift engineer.</div>
      <button class="btn acc" id="cstart">▶ Start work now</button></div>` : ""}
    ${!isNew && c.status === "in_progress" && canEdit() ? `<div class="card" style="margin-bottom:12px"><h2 style="margin-top:0">Finish the work</h2>
      <div class="grid2"><label class="f">Result<select id="cout">${Object.entries(COUT).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label></div>
      <label class="f">Notes <span class="muted">(required if rolled back or partly done — an issue is opened automatically)</span><textarea id="cnote" rows="3"></textarea></label>
      <button class="btn ok" id="cdone">✓ Work finished</button></div>` : ""}
    ${!isNew && ["completed", "closed"].includes(c.status) ? `<div class="card" style="margin-bottom:12px"><h2 style="margin-top:0">Result</h2>
      <div><b>${esc(COUT[c.outcome] || "")}</b>${c.outcome_note ? ` — ${esc(c.outcome_note)}` : ""}</div>
      ${c.issue_id ? `<div class="small" style="margin-top:6px">Follow-up issue <a href="#" id="cissue">#${c.issue_id}</a></div>` : ""}
      ${c.review ? `<div style="margin-top:10px"><b>Post-implementation review:</b> ${esc(c.review)}</div>` : ""}
      ${canReview(c) ? `<label class="f" style="margin-top:10px">Post-implementation review <span class="muted">— did it go to plan, lessons, documents to update (SOP/MOP, drawings, asset register)</span><textarea id="crev" rows="3"></textarea></label>
        <button class="btn pri" id="cclose">Close change</button>` : c.status === "completed" ? `<div class="small muted" style="margin-top:8px">Waiting for review and closure by a Deputy Manager or DC Manager.</div>` : ""}</div>` : ""}

    ${isNew ? "" : `<div class="card"><h2 style="margin-top:0">History</h2>
      <div class="tl">${log.map(l => `<div class="ev"><span class="small muted nowrap">${fmtDT(l.at)}</span> <b>${esc(l.by_name || "")}</b> ${esc(l.action)}${l.role ? ` as ${esc(roleName(l.role))}` : ""}${l.comment ? `<div class="small">${esc(l.comment)}</div>` : ""}</div>`).join("") || `<div class="muted small">Nothing yet.</div>`}</div>
      <div class="row" style="margin-top:10px"><input type="text" id="ccm" placeholder="Add a comment" style="flex:1"><button class="btn sm" id="ccmb">Add</button></div></div>`}`;

  const rpc = async (fn, args, ok) => { await q(sb.rpc(fn, args)); if (ok) toast(ok); CMX = null; route(); };
  const formRow = () => ({
    title: $("#c_title").value.trim(), site: $("#c_site").value, category: $("#c_cat").value, ctype: $("#c_type").value, risk: $("#c_risk").value,
    planned_start: cairoISO($("#c_ps").value), planned_end: cairoISO($("#c_pe").value), systems: $("#c_sys").value.trim() || null, vendor: $("#c_ven").value.trim() || null,
    description: $("#c_desc").value.trim() || null, reason: $("#c_why").value.trim() || null, impact: $("#c_imp").value.trim() || null,
    mop: $("#c_mop").value.trim() || null, rollback: $("#c_rb").value.trim() || null
  });
  if (editable) {
    const upd = () => { $("#ctrack").innerHTML = approvalTrack({ ...c, ctype: $("#c_type").value, risk: $("#c_risk").value, status: "draft" }, []); };
    $("#c_type").onchange = upd; $("#c_risk").onchange = upd;
    const save = async () => {
      const row = formRow();
      if (!row.title) { toast("Write a title", true); return null; }
      if (row.planned_start && row.planned_end && row.planned_end <= row.planned_start) { toast("The planned end must be after the start", true); return null; }
      if (isNew) { const r = await q(sb.from("changes").insert(row).select("id").single()); return r.id; }
      await q(sb.from("changes").update(row).eq("id", c.id)); return c.id;
    };
    $("#cform").onsubmit = async e => { e.preventDefault(); const id = await save(); if (!id) return; toast("Saved"); if (isNew) location.hash = "changes/" + id; else route(); };
    const sub = $("#csub");
    if (sub) sub.onclick = async () => {
      const id = await save(); if (!id) return;
      const r = await q(sb.rpc("change_submit", { p_id: id }));
      if (!r.ok) return toast("Fill these before submitting: " + r.missing.join(", "), true);
      toast("Submitted for approval"); route();
    };
  }
  const can = $("#ccan");
  if (can) can.onclick = async () => {
    const why = prompt("Why is this change cancelled?"); if (why === null) return;
    await rpc("change_cancel", { p_id: c.id, p_comment: why }, "Change cancelled");
  };
  $$("[data-dec]").forEach(b => b.onclick = async () => {
    const d = b.dataset.dec, cm = $("#dcm").value.trim();
    if (d !== "approved" && !cm) return toast("Write the reason in the comment box", true);
    if (d === "rejected" && !confirm("Reject this change? The requester has to raise a new request.")) return;
    await rpc("change_decide", { p_id: c.id, p_decision: d, p_comment: cm || null }, d === "approved" ? "Approved ✓" : d === "returned" ? "Returned to the requester" : "Rejected");
  });
  const st = $("#cstart");
  if (st) st.onclick = async () => {
    const early = c.planned_start && Date.now() < new Date(c.planned_start) - 15 * 60000, late = c.planned_end && Date.now() > new Date(c.planned_end);
    if ((early || late) && !confirm(`You are ${early ? "before" : "after"} the approved window (${fmtDT(c.planned_start)} → ${fmtDT(c.planned_end)}). Start anyway?`)) return;
    await rpc("change_start", { p_id: c.id }, "Work started");
  };
  const dn = $("#cdone");
  if (dn) dn.onclick = async () => {
    const o = $("#cout").value, n = $("#cnote").value.trim();
    if (o !== "successful" && !n) return toast("Describe what happened", true);
    await rpc("change_complete", { p_id: c.id, p_outcome: o, p_note: n || null }, o === "successful" ? "Work recorded as successful" : "Recorded — follow-up issue opened");
  };
  const cl = $("#cclose");
  if (cl) cl.onclick = async () => {
    const r = $("#crev").value.trim(); if (!r) return toast("Write the review", true);
    await rpc("change_close", { p_id: c.id, p_review: r }, "Change closed");
  };
  const ci = $("#cissue"); if (ci) ci.onclick = e => { e.preventDefault(); openIssue(c.issue_id); };
  const cmb = $("#ccmb");
  if (cmb) cmb.onclick = async () => { const t = $("#ccm").value.trim(); if (!t) return; await rpc("change_comment", { p_id: c.id, p_comment: t }, "Comment added"); };
  const pr = $("#cprint");
  if (pr) pr.onclick = () => printChange(c, log);
}

function printChange(c, log) {
  const sig = stepSigners(c, log);
  const f = (k, v) => `<tr><th style="width:26%;text-align:left;vertical-align:top;padding:5px;border:1px solid #bbb;background:#f3f5f9">${k}</th><td style="padding:5px;border:1px solid #bbb;white-space:pre-wrap">${esc(v || "")}</td></tr>`;
  printHTML(`<h2 style="margin:0">${esc(BRAND())} — Change request ${chgNo(c.id)}</h2>
    <div style="margin:4px 0 10px">Status: <b>${esc(CST[c.status])}</b> · printed ${fmtDT(new Date())}</div>
    <table style="border-collapse:collapse;width:100%;font-size:12px">
      ${f("Title", c.title)}${f("Site", siteName(c.site))}${f("Type / risk / category", `${c.ctype} / ${c.risk} / ${c.category}`)}
      ${f("Planned window", `${fmtDT(c.planned_start)} → ${fmtDT(c.planned_end)}`)}${f("Equipment / systems", c.systems)}${f("Vendor", c.vendor)}
      ${f("Requested by", `${c.requester_name} · ${fmtDT(c.created_at)}`)}${f("What will be done", c.description)}${f("Why", c.reason)}
      ${f("Impact during the work", c.impact)}${f("Method of procedure", c.mop)}${f("Rollback plan", c.rollback)}
      ${c.outcome ? f("Result", `${COUT[c.outcome]}${c.outcome_note ? " — " + c.outcome_note : ""}`) : ""}${c.review ? f("Post-implementation review", c.review) : ""}
    </table>
    <h3>Approvals</h3>
    <table style="border-collapse:collapse;width:100%;font-size:12px"><tr>${c.steps.map((r, i) => `<td style="border:1px solid #bbb;padding:6px;vertical-align:top"><b>${esc(roleName(r))}</b><br>${sig[i] ? `${esc(sig[i].by_name)}<br>${fmtDT(sig[i].at)}<br>(approved in portal)` : "<br><br>Signature: ____________"}</td>`).join("")}</tr></table>
    <h3>Implementation</h3>
    <table style="border-collapse:collapse;width:100%;font-size:12px"><tr>
      <td style="border:1px solid #bbb;padding:6px">Started: ${fmtDT(c.started_at) || "__________"}</td><td style="border:1px solid #bbb;padding:6px">Finished: ${fmtDT(c.ended_at) || "__________"}</td>
      <td style="border:1px solid #bbb;padding:6px">Shift engineer: ____________</td></tr></table>`);
}

/* ---------------- KPI DASHBOARD ---------------- */
const KR = { from: addDays(dayStr(), -29), to: dayStr() };
async function viewKpi() {
  const k = await q(sb.rpc("kpi", { p_from: KR.from, p_to: KR.to, p_site: S.site || null }));
  let tq = sb.from("tool_issues").select("id,status,tool").gte("created_at", new Date(KR.from + "T00:00:00+02:00").toISOString()).lt("created_at", new Date(addDays(KR.to, 1) + "T00:00:00+02:00").toISOString());
  let cq = sb.from("checklist_runs").select("id,eng_decision").eq("kind", "shift").not("signed_at", "is", null).gte("started_at", new Date(KR.from + "T00:00:00+02:00").toISOString()).lt("started_at", new Date(addDays(KR.to, 1) + "T00:00:00+02:00").toISOString());
  if (S.site) { tq = tq.eq("site", S.site); cq = cq.eq("site", S.site); }
  const [tl, cr] = await Promise.all([tq.then(r => r.data || []), cq.then(r => r.data || [])]);
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const tile = (v, l, cls = "") => `<div class="tile ${cls}"><div class="v">${v}</div><div class="l">${l}</div></div>`;
  const on = k.open_now || {};
  const html = `<div class="tiles">
      ${tile((k.coverage_pct ?? 0) + "%", `Checklist coverage · ${k.runs_signed} signed of ${k.days * k.sites} site-days`, k.coverage_pct >= 95 ? "good" : k.coverage_pct >= 80 ? "warn" : "bad")}
      ${tile((k.pass_pct ?? "–") + (k.pass_pct !== null ? "%" : ""), `Checks accepted · ${k.readings_bad + k.checks_bad} faulty`, k.pass_pct >= 98 ? "good" : "warn")}
      ${tile(k.readings_bad, `Readings out of range (of ${k.readings})`, k.readings_bad ? "bad" : "good")}
      ${tile(k.photos, "Photo evidence captured")}
      ${tile(on.total || 0, `Open issues now · ${on.critical || 0} critical · ${on.high || 0} high`, (on.critical || on.high) ? "bad" : "good")}
      ${tile(k.issues_opened + " / " + k.issues_closed, "Issues opened / closed")}
      ${tile(k.mttr_hours !== null ? k.mttr_hours + " h" : "–", "Mean time to resolve")}
      ${tile(on.older_7d || 0, "Open over 7 days", on.older_7d ? "warn" : "good")}
      ${tile(k.mfa_ops, `MFA operations · avg ${k.mfa_avg_min ?? "–"} min`)}
      ${tile(k.mfa_pending_witness, "MFA witness not confirmed", k.mfa_pending_witness ? "warn" : "good")}
      ${tile(pct(k.u_used, k.u_total) + "%", `Rack space used · ${k.u_used}/${k.u_total} U`)}
      ${tile(pct(k.kw_used, k.kw_cap) + "%", `Rack power planned · ${(+k.kw_used).toFixed(1)}/${k.kw_cap} kW`, pct(k.kw_used, k.kw_cap) > 85 ? "warn" : "")}
      ${tile(pct(cr.filter(r => r.eng_decision).length, cr.length) + "%", `Signed shift checklists reviewed by engineer · ${cr.filter(r => r.eng_decision === "not_concur").length} not concurred`, cr.length && cr.every(r => r.eng_decision) ? "good" : "warn")}
      ${tile(tl.length, `Tool issues reported · ${tl.filter(x => x.status !== "closed").length} still open · ${tl.filter(x => x.tool === "laptop").length} laptop · ${tl.filter(x => x.tool === "fluke").length} Fluke`, tl.some(x => x.status !== "closed") ? "warn" : "good")}
    </div>
    <div class="spacer"></div>
    <div class="chart"><h3>Daily activity</h3>${barsChart(k.daily)}
      <div class="legend"><span><i style="background:#1d8a4b"></i>Checklists signed</span><span><i style="background:#c62828"></i>Faulty / out of range</span><span><i style="background:#e8771e"></i>Issues opened</span><span><i style="background:#2563eb"></i>MFA operations</span></div></div>
    <div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(340px,1fr))">
      ${(k.series || []).map(s => `<div class="chart"><h3>${esc(s.title)} <span class="muted small">${esc(s.unit || "")} · ok ${s.min_ok ?? "…"}–${s.max_ok ?? "…"}</span></h3>${lineChart(s, k.daily.map(d => d.d))}</div>`).join("")}
    </div>
    <div class="cards">
      <div class="chart"><h3>Issues by source</h3>${hbars(k.by_source)}</div>
      <div class="chart"><h3>MFA operations by system</h3>${hbars(k.mfa_by_system)}</div>
    </div>`;
  $("#view").innerHTML = `<h1>KPIs — ${esc(siteName(S.site))}</h1>
    <div class="row" style="margin-bottom:12px">
      ${[["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["m", "This month"]].map(([v, l]) => `<button class="btn sm" data-r="${v}">${l}</button>`).join("")}
      <input type="date" id="kf" value="${KR.from}"><span>→</span><input type="date" id="kt" value="${KR.to}">
      <div class="grow"></div><button class="btn sm" id="kp">🖨 Print / PDF</button></div>
    <div id="kbody">${html}</div>`;
  $$("[data-r]").forEach(b => b.onclick = () => {
    const t = dayStr(); KR.to = t;
    KR.from = b.dataset.r === "m" ? t.slice(0, 8) + "01" : addDays(t, -(+b.dataset.r - 1)); route();
  });
  $("#kf").onchange = e => { KR.from = e.target.value; route(); };
  $("#kt").onchange = e => { KR.to = e.target.value; route(); };
  $("#kp").onclick = () => printHTML(`<h1>${esc(BRAND())} — KPI report</h1><div class="meta">${esc(siteName(S.site))} · ${KR.from} to ${KR.to} · printed ${fmtDT(new Date())} by ${esc(S.me.full_name)}</div>${html}`);
}
function barsChart(daily) {
  const W = 900, H = 200, P = 26, n = daily.length || 1;
  const max = Math.max(1, ...daily.map(d => Math.max(d.signed, d.bad, d.opened, d.mfa)));
  const bw = (W - P * 2) / n, sub = Math.max(1, (bw - 4) / 4);
  const cols = ["#1d8a4b", "#c62828", "#e8771e", "#2563eb"];
  let s = `<svg viewBox="0 0 ${W} ${H + 24}" role="img"><line x1="${P}" y1="${H}" x2="${W - P}" y2="${H}" stroke="#ccd"/>`;
  s += `<text x="2" y="12" font-size="11" fill="#889">${max}</text>`;
  daily.forEach((d, i) => {
    [d.signed, d.bad, d.opened, d.mfa].forEach((v, j) => {
      const h = v / max * (H - 16);
      if (v) s += `<rect x="${P + i * bw + 2 + j * sub}" y="${H - h}" width="${sub - 0.5}" height="${h}" fill="${cols[j]}"><title>${d.d}: ${v}</title></rect>`;
    });
    if (n <= 31 ? i % Math.ceil(n / 10) === 0 : i % Math.ceil(n / 8) === 0)
      s += `<text x="${P + i * bw + bw / 2}" y="${H + 16}" font-size="11" fill="#667" text-anchor="middle">${d.d.slice(5)}</text>`;
  });
  return s + "</svg>";
}
function lineChart(s, days) {
  const W = 420, H = 150, P = 30;
  const pts = s.points; const vals = pts.flatMap(p => [+p.min, +p.max]).concat([s.min_ok, s.max_ok].filter(v => v !== null).map(Number));
  let lo = Math.min(...vals), hi = Math.max(...vals); if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.1; lo -= pad; hi += pad;
  const n = days.length, X = d => P + (days.indexOf(d) / Math.max(1, n - 1)) * (W - P - 8), Y = v => 8 + (hi - v) / (hi - lo) * (H - 16);
  let o = `<svg viewBox="0 0 ${W} ${H + 18}" role="img">`;
  if (s.min_ok !== null || s.max_ok !== null) {
    const a = Y(s.max_ok !== null ? +s.max_ok : hi), b = Y(s.min_ok !== null ? +s.min_ok : lo);
    o += `<rect x="${P}" y="${a}" width="${W - P - 8}" height="${b - a}" fill="#1d8a4b" opacity=".08"/>`;
  }
  [lo + pad, hi - pad].forEach(v => o += `<text x="2" y="${Y(v) + 4}" font-size="10" fill="#889">${Math.round(v * 10) / 10}</text>`);
  pts.forEach(p => o += `<line x1="${X(p.d)}" x2="${X(p.d)}" y1="${Y(+p.max)}" y2="${Y(+p.min)}" stroke="#9db4dd" stroke-width="3"/>`);
  o += `<polyline fill="none" stroke="#123e7a" stroke-width="2" points="${pts.map(p => X(p.d) + "," + Y(+p.avg)).join(" ")}"/>`;
  pts.forEach(p => {
    const bad = (s.min_ok !== null && +p.min < +s.min_ok) || (s.max_ok !== null && +p.max > +s.max_ok);
    o += `<circle cx="${X(p.d)}" cy="${Y(+p.avg)}" r="3.5" fill="${bad ? "#c62828" : "#123e7a"}"><title>${p.d}: avg ${p.avg} (min ${p.min}, max ${p.max})</title></circle>`;
  });
  o += `<text x="${P}" y="${H + 14}" font-size="10" fill="#667">${days[0].slice(5)}</text><text x="${W - 8}" y="${H + 14}" font-size="10" fill="#667" text-anchor="end">${days[n - 1].slice(5)}</text>`;
  return o + "</svg>";
}
function hbars(obj) {
  const e = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
  if (!e.length) return `<div class="muted small">No data in this period.</div>`;
  const max = Math.max(...e.map(x => x[1]));
  return `<div class="hbars">${e.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><span><b style="width:${v / max * 100}%"></b></span><span class="right">${v}</span></div>`).join("")}</div>`;
}

const PORTAL_URL = "https://dc-ops-portal.cibdcs.workers.dev/";
/* ---------------- ADMIN ---------------- */
async function refreshPeople() { S.people = await q(sb.from("profiles").select("id,full_name,role,is_dc,active,site,phone,cm_role,job").order("full_name")); }
function loginMsg(r) {
  const url = PORTAL_URL;
  return `${BRAND()} portal\n${url}\n\nSign in with:\nWhatsApp number: ${showPhone(r.phone)}\nTemporary password: ${r.password}\n\n`
    + `1) Choose your own password after signing in.\n2) Press "PIN" at the top and set your personal 6-digit PIN. Keep it secret: it is your signature on checklists.\n\n`
    + `بوابة مراكز البيانات\nادخل برقم الواتساب وكلمة المرور المؤقتة أعلاه، ثم اختر كلمة مرورك، ثم اضغط «PIN» أعلى الصفحة وأنشئ رقمك السري المكوّن من 6 أرقام. لا تشاركه مع أحد، فهو توقيعك على القوائم.`;
}
function credsModal(r, isNew) {
  const url = PORTAL_URL;
  const msg = loginMsg(r);
  const m = modal(`<h2>${isNew ? "Account created" : "New password"} — ${esc(r.name || "")}</h2>
    <div class="card" style="font-size:16px">Number: <b>${esc(showPhone(r.phone))}</b><br>Temporary password: <b style="font-family:monospace;letter-spacing:1px">${esc(r.password)}</b></div>
    <div class="small muted" style="margin:8px 0">This password is shown only now. They must change it at first sign-in.</div>
    <div class="row"><a class="btn pri" target="_blank" rel="noopener" href="https://wa.me/${esc(r.phone)}?text=${encodeURIComponent(msg)}">Send on WhatsApp</a>
    <button class="btn" id="cpy">Copy message</button><button class="btn" data-close>Done</button></div>`);
  $("#cpy", m).onclick = async () => { try { await navigator.clipboard.writeText(msg); toast("Copied"); } catch (e) { toast("Copy not allowed here — select the text instead", true); } };
}
async function viewAdmin() {
  if (!isAdmin()) { $("#view").innerHTML = `<div class="card">Admins only.</div>`; return; }
  const pins = {}; (await sb.rpc("admin_pin_status").then(r => r.data || [], () => [])).forEach(x => pins[x.user_id] = x);
  const [people, items, use, audit, mtx] = await Promise.all([
    q(sb.from("profiles").select("*").order("created_at")),
    q(sb.from("checklist_items").select("*").order("sort").order("id")),
    q(sb.rpc("data_usage")),
    q(sb.from("audit_log").select("*").order("id", { ascending: false }).limit(150)),
    q(sb.from("change_matrix").select("*"))]);
  const st = S.settings;
  const pctUse = Math.round(use.photo_mb / use.budget_mb * 100);
  $("#view").innerHTML = `<h1>Admin</h1>
    <h2>Users</h2>
    <div class="card" style="margin-bottom:8px"><form id="addu" class="grid2">
      <label class="f">Full name<input type="text" id="u_name" required maxlength="80"></label>
      <label class="f">WhatsApp number<input type="tel" id="u_phone" placeholder="01012345678 or 254712345678" inputmode="tel" required></label>
      <label class="f">Role<select id="u_role"><option value="operator">operator — fills checklists, MFA, racks, issues</option><option value="viewer">viewer — read only</option><option value="admin">admin — everything incl. users</option></select></label>
      <label class="f">Job<select id="u_job"><option value="">—</option>${Object.entries(JOBS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
      <label class="f">Home site<select id="u_site"><option value="">—</option>${S.sites.map(s => `<option>${esc(s.id)}</option>`).join("")}</select></label>
      <label class="f">First password <span class="muted">(leave empty for a random one)</span><input type="text" id="u_pw" minlength="8" autocomplete="off"></label>
      <label class="f" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="u_dc" checked> DC rep (may sign as MFA witness)</label>
      <div class="row" style="align-items:flex-end"><button class="btn pri">+ Add person</button></div></form>
      <div class="small muted" style="margin-top:6px">People sign in with their WhatsApp number and password. After adding someone you can send them their login on WhatsApp; they choose their own password the first time.</div></div>
    <details class="card" style="margin-bottom:8px"><summary><b>+ Add several people at once</b> <span class="small muted">— paste the team, then send each one their login on WhatsApp</span></summary>
      <form id="bulku" style="margin-top:8px">
        <div class="small muted">One person per line: <b>Name, WhatsApp number, job</b>. Job is <b>technician</b>, <b>engineer</b> or <b>manager</b> (manager = admin, can reset PINs and concur instead of an engineer). Home site: the site selected at the top.</div>
        <textarea id="bu_txt" rows="8" style="width:100%;font-family:monospace;margin-top:6px" placeholder="Ahmed Mahrous, 01012345678, technician&#10;Mohamed Desoky, 01112345678, engineer&#10;Mohamed El-Khodary, 01212345678, manager"></textarea>
        <button class="btn pri" style="margin-top:6px">Create accounts</button></form>
      <div id="bu_out"></div></details>
    <div class="tw"><table class="t"><tr><th>Name</th><th>WhatsApp</th><th>Role</th><th>Job</th><th>Change approver</th><th>DC rep</th><th>Home site</th><th>Active</th><th>PIN</th><th></th></tr>
      ${people.map(p => `<tr data-p="${p.id}"><td><input type="text" data-f="full_name" value="${esc(p.full_name)}"></td><td class="small nowrap">${esc(showPhone(p.phone) || p.email || "")}${p.must_change_pw ? ` <span class="badge" title="Has not chosen a password yet">new</span>` : ""}</td>
        <td><select data-f="role">${["admin", "operator", "viewer"].map(r => `<option ${r === p.role ? "selected" : ""}>${r}</option>`).join("")}</select></td>
        <td><select data-f="job"><option value="">—</option>${Object.entries(JOBS).map(([k, v]) => `<option value="${k}" ${k === p.job ? "selected" : ""}>${v}</option>`).join("")}</select></td>
        <td><select data-f="cm_role"><option value="">—</option>${Object.entries(CM_ROLES).map(([k, v]) => `<option value="${k}" ${k === p.cm_role ? "selected" : ""}>${v}</option>`).join("")}</select></td>
        <td><input type="checkbox" data-f="is_dc" ${p.is_dc ? "checked" : ""}></td>
        <td><select data-f="site"><option value="">—</option>${S.sites.map(s => `<option ${s.id === p.site ? "selected" : ""}>${esc(s.id)}</option>`).join("")}</select></td>
        <td><input type="checkbox" data-f="active" ${p.active ? "checked" : ""} ${p.id === S.user.id ? "disabled" : ""}></td>
        <td class="nowrap">${pins[p.id] ? `<span class="badge ${pins[p.id].locked ? "b-bad" : "b-ok"}">${pins[p.id].locked ? "locked" : "set"}</span> <button class="btn sm" data-clrpin="${p.id}" title="Clear the PIN so they can set a new one">Clear</button>` : `<span class="badge b-gray">not set</span>`}</td>
        <td class="nowrap">${p.phone ? `<button class="btn sm" data-reset="${p.id}">Reset password</button>` : ""}${p.id !== S.user.id ? ` <button class="btn sm" data-del="${p.id}" title="Remove">🗑</button>` : ""}</td></tr>`).join("")}</table></div>

    <h2>Change approval matrix</h2>
    <div class="small muted" style="margin-bottom:6px">Which approvals each change needs, in order (Site Lead → Deputy Manager → DC Manager). A higher role may sign a lower step, and that signature also covers the next steps up to their own level. Nobody approves their own change. Closing after the work always needs a Deputy Manager or DC Manager review.</div>
    <div class="tw" style="max-height:none"><table class="t"><tr><th>Type</th><th>Risk</th>${Object.values(CM_ROLES).map(v => `<th>${v}</th>`).join("")}</tr>
      ${mtx.sort((a, b) => ["standard", "normal", "emergency"].indexOf(a.ctype) - ["standard", "normal", "emergency"].indexOf(b.ctype) || ["low", "medium", "high"].indexOf(a.risk) - ["low", "medium", "high"].indexOf(b.risk))
        .map(m => `<tr data-mx="${m.ctype}|${m.risk}"><td>${esc(m.ctype)}</td><td>${sevBadge(m.risk)}</td>${Object.keys(CM_ROLES).map(r => `<td><input type="checkbox" data-r="${r}" ${m.steps.includes(r) ? "checked" : ""}></td>`).join("")}</tr>`).join("")}</table></div>

    <h2>Checklist items</h2>
    <div class="small muted" style="margin-bottom:6px">Readings outside the OK range open an issue automatically and feed the KPI charts. Leave site empty to use the item at every site.</div>
    <div class="tw"><table class="t"><tr><th>Order</th><th>Area</th><th>Item</th><th>Type</th><th>Unit</th><th>Min OK</th><th>Max OK</th><th>Photo</th><th>Site</th><th>Active</th></tr>
      ${items.map(i => itemRow(i)).join("")}${itemRow({ id: "new", sort: (items.length + 1) * 10, area: "", title: "", kind: "check", active: true })}</table></div>

    <h2>Sites</h2>
    <div class="tw"><table class="t"><tr><th>Code</th><th>Name</th><th>Order</th><th>Active</th></tr>
      ${S.sites.map(s => `<tr data-site-row="${esc(s.id)}"><td><b>${esc(s.id)}</b></td><td><input type="text" data-f="name" value="${esc(s.name)}"></td><td><input type="number" data-f="sort" value="${s.sort}" style="width:70px"></td><td><input type="checkbox" data-f="active" ${s.active ? "checked" : ""}></td></tr>`).join("")}
      <tr data-site-row=""><td><input type="text" data-f="id" placeholder="CODE" style="width:90px"></td><td><input type="text" data-f="name" placeholder="New site name"></td><td><input type="number" data-f="sort" value="${S.sites.length + 1}" style="width:70px"></td><td><button class="btn sm" id="addsite">Add</button></td></tr></table></div>

    <h2>Settings</h2>
    <div class="card"><form id="stf" class="grid2">
      <label class="f">Auto sign-out after idle (minutes)<input type="number" id="s1" min="2" max="240" value="${st.idle_minutes}"></label>
      <label class="f">Photo space budget (MB, free plan max 400)<input type="number" id="s2" min="20" max="400" value="${st.photo_budget_mb}"></label>
      <label class="f">Keep photos for (days)<input type="number" id="s3" min="7" max="3650" value="${st.photo_keep_days}"></label>
      <label class="f">Rack power alert at (% of capacity)<input type="number" id="s4" min="50" max="100" value="${st.rack_kw_alert_pct}"></label>
      <label class="f">MFA session flagged after (hours)<input type="number" id="s5" min="1" max="72" value="${st.mfa_open_hours}"></label>
      <label class="f">Monthly pack goes to (comma between e-mails)<input type="text" id="s6" value="${esc(st.report_emails || "")}"></label>
      <div class="row" style="align-items:flex-end"><button class="btn pri">Save settings</button></div></form></div>

    <h2>Monthly pack</h2>
    <div class="card"><div class="row" style="align-items:flex-end">
      <label class="f">Month<input type="month" id="mpm" value="${addDays(dayStr().slice(0, 8) + "01", -1).slice(0, 7)}"></label>
      <button class="btn" id="mpv">👁 Preview / print</button><button class="btn pri" id="mps">✉ Send now</button></div>
      <div class="small muted">Sent by itself on the 1st of every month at 08:00 to: <b>${esc(st.report_emails || "—")}</b>. Holds shift presence with technician names and mobiles, missing shifts, the engineer round, faulty items, room photo coverage, the MFA register and changes.</div>
      <div class="small" id="mplog" style="margin-top:6px"></div></div>

    <h2>Database space</h2>
    <div class="card"><div class="row"><b>${use.db_mb} MB</b><span class="muted">used of the 500 MB free plan</span></div>
      <div class="bar ${use.db_mb > 420 ? "b" : use.db_mb > 350 ? "w" : ""}"><i style="width:${Math.min(100, use.db_mb / 5)}%"></i></div>
      <div class="small">Photos: ${use.photo_mb} MB (${use.photos}) of ${use.budget_mb} MB budget (${pctUse}%) — oldest photos are removed first when full. Logs are never removed.</div>
      <div class="small muted" style="margin-top:6px">${use.runs} checklists · ${use.results} answers · ${use.issues} issues · ${use.mfa} MFA entries · ${use.devices} rack devices · ${use.audit} audit records</div>
      <div class="row" style="margin-top:10px"><button class="btn sm" id="bk">⬇ Full backup (JSON, without photos)</button><button class="btn sm" id="bkp">⬇ Backup with photos</button></div></div>

    <h2>Deleted issues</h2>
    <div id="dbin" class="small muted">Loading…</div>

    <h2>Audit log <span class="small muted">(last 150 changes)</span></h2>
    <div class="tw"><table class="t"><tr><th>When</th><th>Who</th><th>What</th><th>Change</th></tr>
      ${audit.map(a => `<tr><td class="nowrap">${fmtDT(a.at)}</td><td>${esc(a.by_name || "system")}</td><td>${esc(a.op.toLowerCase())} ${esc(a.tbl)} #${esc(a.row_id)}</td>
        <td class="small" style="max-width:420px;word-break:break-word">${esc(JSON.stringify(a.change).slice(0, 220))}</td></tr>`).join("")}</table></div>`;

  $$("[data-p]").forEach(tr => $$("[data-f]", tr).forEach(inp => inp.onchange = async () => {
    const v = inp.type === "checkbox" ? inp.checked : inp.value || (inp.dataset.f === "site" ? null : "");
    await q(sb.from("profiles").update({ [inp.dataset.f]: v }).eq("id", tr.dataset.p));
    if (tr.dataset.p === S.user.id) S.me[inp.dataset.f] = v;
    toast(inp.dataset.f === "active" && v ? "Switched on — use Reset password to send them a new password" : "Saved"); await refreshPeople();
  }));
  $$("[data-mx]").forEach(tr => $$("[data-r]", tr).forEach(cb => cb.onchange = async () => {
    const [ctype, risk] = tr.dataset.mx.split("|");
    const steps = Object.keys(CM_ROLES).filter(r => $(`[data-r="${r}"]`, tr).checked);
    if (!steps.length && !confirm("With no approval step, this type of change is approved as soon as it is submitted. Continue?")) { cb.checked = true; return; }
    await q(sb.from("change_matrix").update({ steps }).eq("ctype", ctype).eq("risk", risk)); CMX = null; toast("Saved");
  }));
  $("#addu").onsubmit = async e => {
    e.preventDefault();
    const ph = normPhone($("#u_phone").value);
    if (!ph) return toast("Enter a valid WhatsApp number, e.g. 01012345678 (with the country code outside Egypt).", true);
    const pw = $("#u_pw").value.trim();
    if (pw && pw.length < 8) return toast("The password must be at least 8 characters.", true);
    const pin = await adminPin(`Adding ${$("#u_name").value.trim()}`); if (!pin) return;
    const b = $("#addu button"); b.disabled = true;
    try {
      const r = await q(sb.rpc("admin_create_user_pin", { p_phone: ph, p_name: $("#u_name").value.trim(), p_role: $("#u_role").value,
        p_is_dc: $("#u_dc").checked, p_site: $("#u_site").value || null, p_password: pw || null, p_job: $("#u_job").value || null, p_pin: pin }));
      if (!r.ok) return toast(r.error, true);
      await refreshPeople(); await route(); credsModal(r, true);
    } finally { b.disabled = false; }
  };
  $("#bulku").onsubmit = async e => {
    e.preventDefault();
    const lines = $("#bu_txt").value.split(/\n/).map(s => s.trim()).filter(Boolean);
    const rows = [], bad = [];
    lines.forEach(l => {
      const [name, num, jobRaw] = l.split(/[,;\t]/).map(s => (s || "").trim());
      const ph = normPhone(num), job = (jobRaw || "").toLowerCase();
      if (!name || !ph || !["technician", "engineer", "manager"].includes(job)) bad.push(l); else rows.push({ name, ph, job });
    });
    if (bad.length) return toast("Check these lines (name, WhatsApp number, technician/engineer/manager):\n" + bad.join("\n"), true);
    if (!rows.length) return toast("Paste at least one line.", true);
    const known = new Set(people.map(p => p.phone));
    const pin = await adminPin(`Adding ${rows.length} people`); if (!pin) return;
    const b = $("#bulku button"); b.disabled = true;
    const done = [];
    try {
      for (const x of rows) {
        if (known.has(x.ph)) { done.push({ name: x.name, skip: true }); continue; }
        const r = await q(sb.rpc("admin_create_user_pin", { p_phone: x.ph, p_name: x.name, p_role: x.job === "manager" ? "admin" : "operator",
          p_is_dc: true, p_site: S.site || null, p_password: null, p_job: x.job === "manager" ? "supervisor" : x.job, p_pin: pin }));
        if (!r.ok) { toast(r.error, true); break; }
        done.push({ ...r, name: r.name || x.name, phone: r.phone || x.ph });
      }
    } finally { b.disabled = false; }
    await refreshPeople();
    $("#bu_out").innerHTML = `<div class="small muted" style="margin:8px 0">Accounts created. Tap each button to open WhatsApp with that person's login ready to send. The passwords are shown only now.</div>
      <div class="tw"><table class="t"><tr><th>Name</th><th>WhatsApp</th><th>Temporary password</th><th></th></tr>
      ${done.map(r => r.skip ? `<tr><td>${esc(r.name)}</td><td colspan="3" class="muted">already has an account — use Reset password on the list below</td></tr>`
        : `<tr><td>${esc(r.name)}</td><td>${esc(showPhone(r.phone))}</td><td style="font-family:monospace">${esc(r.password)}</td>
           <td><a class="btn sm pri" target="_blank" rel="noopener" href="https://wa.me/${esc(r.phone)}?text=${encodeURIComponent(loginMsg(r))}">💬 Send on WhatsApp</a></td></tr>`).join("")}</table></div>`;
    $("#bu_txt").value = "";
  };
  $$("[data-reset]").forEach(b => b.onclick = async () => {
    const p = people.find(x => x.id === b.dataset.reset);
    if (!confirm(`Give ${p.full_name} a new temporary password? Their current password stops working.`)) return;
    const r = await q(sb.rpc("admin_reset_password", { p_id: p.id, p_password: null }));
    await route(); credsModal(r, false);
  });
  $$("[data-clrpin]").forEach(b => b.onclick = async () => {
    const p = people.find(x => x.id === b.dataset.clrpin);
    if (!confirm(`Clear the PIN of ${p.full_name}? They must set a new PIN before starting or signing.`)) return;
    await q(sb.rpc("admin_clear_pin", { p_id: p.id })); toast("PIN cleared"); route();
  });
  $$("[data-del]").forEach(b => b.onclick = async () => {
    const p = people.find(x => x.id === b.dataset.del);
    if (!confirm(`Remove ${p.full_name} (${showPhone(p.phone)})?\nIf they have checklists or MFA entries, the account is switched off instead so the logs keep their name.`)) return;
    const pin = await adminPin(`Removing ${p.full_name}`); if (!pin) return;
    const res = await q(sb.rpc("admin_remove_user_pin", { p_id: p.id, p_pin: pin }));
    if (!res.ok) return toast(res.error, true);
    toast(res.result === "deleted" ? "Account deleted" : "Account switched off — logs kept"); await refreshPeople(); route();
  });
  $$("[data-item-row]").forEach(tr => $$("[data-f]", tr).forEach(inp => inp.onchange = async () => {
    const id = tr.dataset.itemRow;
    const row = {};
    $$("[data-f]", tr).forEach(x => { const f = x.dataset.f; row[f] = x.type === "checkbox" ? x.checked : ["min_ok", "max_ok", "sort"].includes(f) ? num(x.value) : (x.value.trim() || null); });
    row.sort = row.sort ?? 0; row.area = row.area || "General";
    if (id === "new") {
      if (!row.title) return;
      await q(sb.from("checklist_items").insert(row)); toast("Item added"); route();
    } else { await q(sb.from("checklist_items").update(row).eq("id", +id)); toast("Saved"); }
  }));
  $$("[data-site-row]").forEach(tr => {
    const id = tr.dataset.siteRow;
    if (id) $$("[data-f]", tr).forEach(inp => inp.onchange = async () => {
      await q(sb.from("sites").update({ [inp.dataset.f]: inp.type === "checkbox" ? inp.checked : inp.dataset.f === "sort" ? +inp.value : inp.value.trim() }).eq("id", id));
      S.sites = await q(sb.from("sites").select("*").order("sort")); toast("Saved");
    });
  });
  $("#addsite").onclick = async () => {
    const tr = $('[data-site-row=""]'); const id = $('[data-f="id"]', tr).value.trim().toUpperCase(), name = $('[data-f="name"]', tr).value.trim();
    if (!id || !name) return toast("Code and name needed", true);
    await q(sb.from("sites").insert({ id, name, sort: +$('[data-f="sort"]', tr).value || 0 }));
    S.sites = await q(sb.from("sites").select("*").order("sort")); shell(); route();
  };
  sb.from("deleted_issues").select("*").order("id", { ascending: false }).limit(50).then(({ data }) => {
    const el = $("#dbin"); if (!el) return;
    el.outerHTML = data && data.length ? `<div class="tw"><table class="t"><tr><th>Deleted</th><th>By</th><th>Issue</th><th>Site</th><th>Title</th><th>Reason</th></tr>${data.map(d => `<tr><td class="nowrap">${fmtDT(d.deleted_at)}</td><td>${esc(d.deleted_by_name || "")}</td><td>#${d.issue_id}</td><td>${esc(d.site || "")}</td><td>${esc(d.title || "")}</td><td>${esc(d.reason)}</td></tr>`).join("")}</table></div>` : `<div class="card muted">No issues deleted.</div>`;
  });
  const mpMonth = () => $("#mpm").value + "-01";
  $("#mpv").onclick = async () => {
    const html = await q(sb.rpc("monthly_pack", { p_month: mpMonth() }));
    const w = window.open(URL.createObjectURL(new Blob([html], { type: "text/html" })), "_blank");
    if (!w) toast("Allow pop-ups to see the preview", true);
  };
  $("#mps").onclick = async () => {
    if (!confirm(`Send the ${$("#mpm").value} pack now to ${S.settings.report_emails}?`)) return;
    const r = await q(sb.rpc("send_monthly_pack", { p_month: mpMonth() }));
    toast("Monthly pack sent to " + r.to.join(", ")); route();
  };
  sb.from("report_log").select("*").order("id", { ascending: false }).limit(5).then(({ data }) => {
    const el = $("#mplog"); if (el && data && data.length) el.innerHTML = "Last sent: " + data.map(l => `${esc(l.month.slice(0, 7))} → ${fmtDT(l.sent_at)}`).join(" · ");
  });
  $("#stf").onsubmit = async e => {
    e.preventDefault();
    const row = { idle_minutes: +$("#s1").value, photo_budget_mb: +$("#s2").value, photo_keep_days: +$("#s3").value, rack_kw_alert_pct: +$("#s4").value, mfa_open_hours: +$("#s5").value, report_emails: $("#s6").value.trim() };
    await q(sb.from("settings").update(row).eq("id", 1)); Object.assign(S.settings, row); bumpIdle(); toast("Settings saved");
  };
  const backup = async withPhotos => {
    toast("Preparing backup…");
    const tables = ["sites", "profiles", "settings", "checklist_items", "checklist_runs", "checklist_results", "tool_issues", "racks", "rack_devices", "issues", "mfa_components", "mfa_log", "audit_log"];
    if (withPhotos) tables.push("photos");
    const out = { exported_at: new Date().toISOString(), by: S.me.full_name };
    for (const t of tables) {
      out[t] = [];
      for (let from = 0; ; from += 1000) {
        const rows = await q(sb.from(t).select("*").order("id").range(from, from + 999));
        out[t].push(...rows); if (rows.length < 1000) break;
      }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
    a.download = `DC-backup-${dayStr()}${withPhotos ? "-photos" : ""}.json`; a.click();
  };
  $("#bk").onclick = () => backup(false);
  $("#bkp").onclick = () => backup(true);
}
function itemRow(i) {
  return `<tr data-item-row="${i.id}">
    <td><input type="number" data-f="sort" value="${i.sort ?? ""}" style="width:64px"></td>
    <td><input type="text" data-f="area" value="${esc(i.area || "")}" placeholder="Area" style="width:150px"><input type="text" data-f="area_ar" dir="rtl" value="${esc(i.area_ar || "")}" placeholder="المنطقة (عربي)" style="width:150px;margin-top:4px"></td>
    <td><input type="text" data-f="title" value="${esc(i.title || "")}" placeholder="${i.id === "new" ? "＋ New item — type and press Enter" : ""}" style="min-width:220px"><input type="text" data-f="title_ar" dir="rtl" value="${esc(i.title_ar || "")}" placeholder="البند (عربي)" style="min-width:220px;margin-top:4px"></td>
    <td><select data-f="kind"><option value="check" ${i.kind === "check" ? "selected" : ""}>Accepted / Faulty</option><option value="reading" ${i.kind === "reading" ? "selected" : ""}>Reading</option></select></td>
    <td><input type="text" data-f="unit" value="${esc(i.unit || "")}" style="width:60px"></td>
    <td><input type="number" step="any" data-f="min_ok" value="${i.min_ok ?? ""}" style="width:70px"></td>
    <td><input type="number" step="any" data-f="max_ok" value="${i.max_ok ?? ""}" style="width:70px"></td>
    <td><input type="checkbox" data-f="photo_required" ${i.photo_required ? "checked" : ""}></td>
    <td><select data-f="site"><option value="">All</option>${S.sites.map(s => `<option ${s.id === i.site ? "selected" : ""}>${esc(s.id)}</option>`).join("")}</select></td>
    <td><input type="checkbox" data-f="active" ${i.active ? "checked" : ""}></td></tr>`;
}
