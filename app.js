import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import * as M from "./money.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const $ = (s) => document.querySelector(s), app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const MODES = { car: "🚗 Car / Cab", bus: "🚌 Bus", train: "🚆 Train", flight: "✈️ Flight", bike: "🏍️ Bike / Two-wheeler", walk: "🚶 Walk" };
const CATS = ["stay", "food", "transport", "activities", "shopping", "other"];
const S = { tab: "balances", trip: null, members: [], stops: [], exps: [], uid: null, charts: [] };

const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10); // IST
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const fmt = (p) => { try { return new Intl.NumberFormat("en-IN", { style: "currency", currency: S.trip?.currency || "INR" }).format(p / 100); } catch { return (p / 100).toFixed(2); } };
const mname = (id) => esc(S.members.find((m) => m.id === id)?.name ?? "?");
const isAdmin = () => S.members.find((m) => m.user_id === S.uid)?.role === "admin";
const open = () => S.trip?.status === "open";
const toast = (m) => { const t = $("#toast"); t.textContent = m; t.className = "show"; clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 3800); };
const guard = async (f) => { try { return await f(); } catch (e) { toast(e.message || String(e)); } };
async function rpc(fn, args) { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; }
const must = ({ data, error }) => { if (error) throw error; return data; };
const localInput = (iso) => { if (!iso) return ""; const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const when = (s) => { const f = (x) => new Date(x).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  return [s.arrive_at && "Arrive " + f(s.arrive_at), s.depart_at && "Depart " + f(s.depart_at), s.stay_hours && `Stay ${s.stay_hours}h`].filter(Boolean).join(" · ") || "No times set"; };

function dialog(html, onSubmit) {
  const d = $("#dlg");
  d.innerHTML = `<form>${html}<div class="row end"><button type="button" class="ghost" data-close>Cancel</button><button class="primary">Save</button></div></form>`;
  const f = d.querySelector("form");
  f.onsubmit = async (e) => {
    e.preventDefault(); const b = f.querySelector(".primary"); b.disabled = true;
    try { await onSubmit(new FormData(f), f); d.close(); } catch (err) { toast(err.message || String(err)); } finally { b.disabled = false; }
  };
  d.showModal(); return f;
}

/* ---------- boot & routing ---------- */
async function init() {
  if (SUPABASE_URL.includes("YOUR-PROJECT")) return (app.innerHTML = `<div class="empty">Supabase is not configured.</div>`);
  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const { data, error } = await sb.auth.signInAnonymously();
    if (error) return (app.innerHTML = `<div class="empty">Sign-in failed: ${esc(error.message)}<br>Enable Anonymous sign-ins in Supabase → Authentication.</div>`);
    session = data.session;
  }
  S.uid = session.user.id;
  let t; sb.channel("ts").on("postgres_changes", { event: "*", schema: "public" }, () => { clearTimeout(t); t = setTimeout(refresh, 350); }).subscribe();
  addEventListener("hashchange", route); route();
}
const refresh = () => (S.trip ? loadTrip(S.trip.id, true) : /^#join=/.test(location.hash) ? 0 : home());
async function route() {
  const h = location.hash;
  if (h.startsWith("#t=")) return loadTrip(h.slice(3));
  if (h.startsWith("#join=")) { S.trip = null; await home(); return joinDialog(decodeURIComponent(h.slice(6))); }
  S.trip = null; home();
}

/* ---------- home ---------- */
async function home() {
  app.innerHTML = `<div class="spin">Loading your trips…</div>`;
  const trips = must(await sb.from("trips").select("*").order("created_at", { ascending: false }));
  app.innerHTML = `<div class="row between"><h1>🧭 TripSplit</h1></div>
  <p class="muted">Plan multi-stop trips together and split costs fairly — even when friends join late or leave early.</p>
  <div class="row"><button class="primary" data-act="new">+ New trip</button><button data-act="join">Join with code</button><button data-act="demo">✨ Load demo trip</button></div>
  <h3 style="margin-top:18px">Your trips</h3>
  ${trips.length ? trips.map((t) => `<a class="card row between" style="text-decoration:none;color:inherit" href="#t=${t.id}">
    <div><b>${esc(t.name)}</b><div class="muted">${esc(t.origin || "")} → ${esc(t.destination || "")} · ${t.start_date} to ${t.end_date}</div></div>
    <span class="chip ${t.status === "closed" ? "x" : "n"}">${t.status}</span></a>`).join("") : `<div class="empty">No trips yet. Create one or join with a code.</div>`}`;
}
const newDialog = () => dialog(`<h2>New trip</h2>
  <label>Trip name</label><input name="name" required placeholder="Rajasthan Trip">
  <div class="g2"><div><label>Origin</label><input name="origin" required placeholder="Delhi"></div><div><label>Destination</label><input name="destination" required placeholder="Udaipur"></div></div>
  <div class="g2"><div><label>Start date</label><input type="date" name="start" required value="${today()}"></div><div><label>End date</label><input type="date" name="end" required value="${addDays(today(), 5)}"></div></div>
  <div class="g2"><div><label>Currency</label><select name="cur"><option>INR</option><option>USD</option><option>EUR</option><option>GBP</option><option>AED</option></select></div>
  <div><label>Your name</label><input name="me" required></div></div>`,
  async (f) => { const id = await rpc("create_trip", { p: { name: f.get("name"), origin: f.get("origin"), destination: f.get("destination"), start_date: f.get("start"), end_date: f.get("end"), currency: f.get("cur"), my_name: f.get("me") } }); location.hash = "#t=" + id; });
const joinDialog = (code = "") => dialog(`<h2>Join a trip</h2><label>Join code</label><input name="code" required value="${esc(code)}" style="text-transform:uppercase">
  <label>Your name</label><input name="me" required>`,
  async (f) => { const id = await rpc("join_trip", { p_code: f.get("code"), p_name: f.get("me") }); location.hash = "#t=" + id; });

/* ---------- trip loading ---------- */
async function loadTrip(id, quiet) {
  if (!quiet) app.innerHTML = `<div class="spin">Loading trip…</div>`;
  const [t, m, st, ex] = await Promise.all([
    sb.from("trips").select("*").eq("id", id).maybeSingle(), sb.from("members").select("*").eq("trip_id", id).order("joined_at"),
    sb.from("stops").select("*").eq("trip_id", id).order("position"),
    sb.from("expenses").select("*, expense_shares(member_id,amount)").eq("trip_id", id).order("expense_day", { ascending: false }).order("created_at", { ascending: false })]);
  if (t.error || !t.data) { toast("Trip not found or you are not a member"); location.hash = ""; return; }
  S.trip = t.data; S.members = must(m); S.stops = must(st); S.exps = must(ex);
  if (S.trip.id !== id) return;
  render();
}
const exl = () => S.exps.map((e) => ({ paidBy: e.paid_by, amount: Number(e.amount), shares: Object.fromEntries(e.expense_shares.map((s) => [s.member_id, Number(s.amount)])) }));
const balMap = () => M.balances(exl(), S.members.map((m) => m.id));

function render() {
  S.charts.forEach((c) => c.destroy()); S.charts = [];
  const t = S.trip, tabs = [["balances", "Balances"], ["expenses", "Expenses"], ["route", "Route"], ["people", "People"], ["report", t.status === "closed" ? "Final report" : "Report"]];
  app.innerHTML = `<div class="row"><a href="#" class="btn sm">← Trips</a></div>
  <h1>${esc(t.name)}</h1><div class="muted">${esc(t.origin || "")} → ${esc(t.destination || "")} · ${t.start_date} to ${t.end_date} · ${t.currency}</div>
  ${t.status === "closed" ? `<div class="banner">🔒 Trip closed — everything is read-only. See the Final report for the settlement.</div>` : ""}
  <div class="tabs">${tabs.map(([k, l]) => `<button class="${S.tab === k ? "on" : ""}" data-act="tab" data-v="${k}">${l}</button>`).join("")}</div>
  ${{ balances: tabBalances, expenses: tabExpenses, route: tabRoute, people: tabPeople, report: tabReport }[S.tab]()}
  ${open() && ["balances", "expenses"].includes(S.tab) ? `<button class="primary or fab" data-act="expense">+ Expense</button>` : ""}`;
  if (S.tab === "report") drawCharts();
}

/* ---------- balances ---------- */
function tabBalances() {
  const bal = balMap(), pays = M.settle(bal);
  return `<h3>Who owes whom (live)</h3>${S.members.map((m) => { const b = bal[m.id] || 0;
    return `<div class="card row between"><div><b>${esc(m.name)}</b> ${m.left_day ? `<span class="chip x">left ${m.left_day}</span>` : ""}</div>
    <div class="${b > 0 ? "pos" : b < 0 ? "neg" : "muted"}">${b > 0 ? "gets back " : b < 0 ? "owes " : "settled "}${b ? fmt(Math.abs(b)) : ""}</div></div>`; }).join("")}
  <h3 style="margin-top:16px">If settled right now</h3>${settleHtml(pays)}`;
}
const settleHtml = (pays) => pays.length ? pays.map((p) => `<div class="card row between"><span><b>${mname(p.from)}</b> pays <b>${mname(p.to)}</b></span><b>${fmt(p.amount)}</b></div>`).join("")
  : `<div class="empty">Everyone is settled up 🎉</div>`;

/* ---------- expenses ---------- */
function tabExpenses() {
  if (!S.exps.length) return `<div class="empty">No expenses yet.<br>Tap “+ Expense” to add the first one.</div>`;
  return S.exps.map((e) => `<div class="card"><div class="row between"><b>${esc(e.title)}</b><b>${fmt(Number(e.amount))}</b></div>
    <div class="muted">${e.expense_day} · <span class="chip n">${e.category}</span> ${e.is_fixed ? '<span class="chip">fixed</span>' : ""}</div>
    <div class="muted">Paid by ${mname(e.paid_by)} · split ${e.split_type} among ${e.expense_shares.map((s) => mname(s.member_id)).join(", ")}</div>
    ${isAdmin() && open() ? `<div class="row end"><button class="sm" data-act="delexp" data-id="${e.id}">Delete</button></div>` : ""}</div>`).join("");
}
function expenseDialog() {
  const t = S.trip, d0 = today() < t.start_date ? t.start_date : today() > t.end_date ? t.end_date : today(), admin = isAdmin();
  const people = (day, exact) => S.members.map((m) => { const ok = M.isEligible({ id: m.id, joinedDay: m.joined_day, leftDay: m.left_day }, day);
    return `<div class="row"><label class="chk grow"><input type="checkbox" name="p" value="${m.id}" ${ok ? "checked" : ""} ${!ok && !admin ? "disabled" : ""}> ${esc(m.name)} ${!ok ? `<span class="chip x">not on trip that day${admin ? " — admin override" : ""}</span>` : ""}</label>
    ${exact ? `<input type="number" step="0.01" min="0" name="x_${m.id}" placeholder="0.00" style="width:110px">` : ""}</div>`; }).join("");
  const f = dialog(`<h2>Add expense</h2><label>Title</label><input name="title" required placeholder="Dinner at Laxmi Mishthan">
  <div class="g2"><div><label>Amount (${t.currency})</label><input name="amount" inputmode="decimal" required placeholder="2400"></div>
  <div><label>Category</label><select name="cat">${CATS.map((c) => `<option>${c}</option>`).join("")}</select></div></div>
  <div class="g2"><div><label>Date</label><input type="date" name="day" value="${d0}" required></div>
  <div><label>Paid by</label><select name="payer">${S.members.map((m) => `<option value="${m.id}" ${m.user_id === S.uid ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></div></div>
  <label class="chk"><input type="checkbox" name="fixed"> Fixed / pre-booked cost (hotel, tickets, rental…)</label>
  <label>Split</label><div class="row"><label class="chk"><input type="radio" name="split" value="equal" checked> Equally</label><label class="chk"><input type="radio" name="split" value="exact"> Exact amounts</label></div>
  <label>Split among</label><div id="ppl">${people(d0, false)}</div>`,
  async (fd) => {
    const amount = M.toPaise(fd.get("amount")), ids = fd.getAll("p"), id = crypto.randomUUID();
    let shares;
    if (fd.get("split") === "equal") shares = M.splitEqual(amount, ids, id);
    else shares = M.splitExact(amount, Object.fromEntries(ids.map((i) => [i, fd.get("x_" + i) ? M.toPaise(fd.get("x_" + i)) : 0])));
    await rpc("add_expense", { p: { id, trip_id: t.id, title: fd.get("title"), amount, category: fd.get("cat"), day: fd.get("day"), paid_by: fd.get("payer"),
      split_type: fd.get("split"), is_fixed: !!fd.get("fixed"), shares: Object.entries(shares).map(([member_id, amount]) => ({ member_id, amount })) } });
    toast("Expense added"); loadTrip(t.id, true);
  });
  const redo = () => { $("#ppl").innerHTML = people(f.day.value, f.split.value === "exact"); };
  f.day.onchange = redo; f.querySelectorAll('[name=split]').forEach((r) => (r.onchange = redo));
}

/* ---------- route ---------- */
function tabRoute() {
  const o = open();
  return `${S.stops.length ? "" : `<div class="empty">No stops yet.</div>`}` + S.stops.map((s, i) => `<div class="card stop"><div class="dot">${i + 1}</div>
    <div class="grow"><b>${esc(s.name)}</b><div class="muted">${when(s)}</div>${s.notes ? `<div class="note">${esc(s.notes)}</div>` : ""}</div>
    ${o ? `<div class="row" style="flex:none"><button class="sm" data-act="up" data-i="${i}" ${i === 0 ? "disabled" : ""}>↑</button><button class="sm" data-act="down" data-i="${i}" ${i === S.stops.length - 1 ? "disabled" : ""}>↓</button>
    <button class="sm" data-act="editstop" data-i="${i}">✎</button><button class="sm" data-act="delstop" data-i="${i}">✕</button></div>` : ""}</div>
    ${i < S.stops.length - 1 ? `<div class="leg"><select data-mode="${s.id}" ${o ? "" : "disabled"}><option value="">Choose travel mode…</option>${Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${s.mode_to_next === k ? "selected" : ""}>${v}</option>`).join("")}</select>
    ${o ? `<button class="sm" data-act="addstop" data-after="${i}">+ stop here</button>` : ""}</div>` : ""}`).join("") +
    (o ? `<div class="row end"><button class="primary" data-act="addstop" data-after="${S.stops.length - 1}">+ Add stop</button></div>` : "");
}
function stopDialog(i, after) {
  const s = i != null ? S.stops[i] : {};
  dialog(`<h2>${i != null ? "Edit" : "Add"} stop</h2><label>Place</label><input name="name" required value="${esc(s.name || "")}">
  <div class="g2"><div><label>Arrival</label><input type="datetime-local" name="arr" value="${localInput(s.arrive_at)}"></div><div><label>Departure</label><input type="datetime-local" name="dep" value="${localInput(s.depart_at)}"></div></div>
  <label>Duration of stay (hours)</label><input type="number" step="0.5" min="0" name="stay" value="${s.stay_hours ?? ""}">
  <label>Notes</label><textarea name="notes" rows="2">${esc(s.notes || "")}</textarea>`,
  async (f) => {
    const row = { name: f.get("name").trim(), arrive_at: f.get("arr") ? new Date(f.get("arr")).toISOString() : null, depart_at: f.get("dep") ? new Date(f.get("dep")).toISOString() : null,
      stay_hours: f.get("stay") || null, notes: f.get("notes") || null };
    if (i != null) must(await sb.from("stops").update(row).eq("id", s.id));
    else {
      const prev = S.stops[after], pos = Math.max(0, ...S.stops.map((x) => x.position)) + 1;
      const mode = prev && after < S.stops.length - 1 ? prev.mode_to_next : null; // new middle stop inherits the leg's mode
      const ins = must(await sb.from("stops").insert({ ...row, trip_id: S.trip.id, position: pos, mode_to_next: mode }).select().single());
      const ids = S.stops.map((x) => x.id); ids.splice(after + 1, 0, ins.id);
      await rpc("reorder_stops", { p_trip: S.trip.id, p_ids: ids });
    }
    loadTrip(S.trip.id, true);
  });
}
const moveStop = async (i, j) => { const ids = S.stops.map((x) => x.id); [ids[i], ids[j]] = [ids[j], ids[i]]; await rpc("reorder_stops", { p_trip: S.trip.id, p_ids: ids }); loadTrip(S.trip.id, true); };

/* ---------- people ---------- */
function tabPeople() {
  const link = `${location.origin}${location.pathname}#join=${S.trip.join_code}`, a = isAdmin() && open();
  return `<div class="card"><div class="muted">Invite with join code</div><div class="row between"><h2 style="letter-spacing:3px">${esc(S.trip.join_code)}</h2>
    <div class="row"><button class="sm" data-act="copy" data-v="${esc(S.trip.join_code)}">Copy code</button><button class="sm" data-act="copy" data-v="${esc(link)}">Copy link</button></div></div></div>
  ${S.members.map((m) => `<div class="card"><div class="row between"><div><b>${esc(m.name)}</b> <span class="chip ${m.role === "admin" ? "" : "n"}">${m.role}</span> ${m.user_id === S.uid ? '<span class="chip n">you</span>' : ""}
    <div class="muted">Joined ${m.joined_day}${m.left_day ? ` · left ${m.left_day}` : ""}</div></div>
    ${a ? `<div class="row"><button class="sm" data-act="${m.left_day ? "rejoin" : "left"}" data-id="${m.id}">${m.left_day ? "Mark active" : "Mark left"}</button>
    <button class="sm" data-act="role" data-id="${m.id}">${m.role === "admin" ? "Make member" : "Make admin"}</button></div>` : ""}</div></div>`).join("")}
  ${a ? `<div class="row end"><button data-act="addmember">+ Add person by name</button></div>` : ""}
  ${a ? `<div class="card" style="margin-top:16px"><b>Close trip</b><div class="muted">Locks all edits and shows the final report and settlement.</div><div class="row end"><button class="or" data-act="close">Close trip &amp; settle</button></div></div>` : ""}`;
}
const updMember = async (id, left, role) => { await rpc("update_member", { p_member: id, p_left: left, p_role: role }); loadTrip(S.trip.id, true); };

/* ---------- report ---------- */
const daysRange = (a, b) => { const r = []; for (let d = a, n = 0; d <= b && n < 90; d = addDays(d, 1), n++) r.push(d); return r; };
function stats() {
  const L = exl(), bal = balMap(), pc = M.paidVsConsumed(L), total = S.exps.reduce((a, e) => a + Number(e.amount), 0);
  const cat = M.groupTotals(S.exps.map((e) => ({ amount: Number(e.amount), c: e.category })), (x) => x.c);
  const day = M.groupTotals(S.exps.map((e) => ({ amount: Number(e.amount), c: e.expense_day })), (x) => x.c);
  const ds = Object.keys(day).sort(), range = ds.length ? daysRange(ds[0] < S.trip.start_date ? ds[0] : S.trip.start_date, ds[ds.length - 1] > S.trip.end_date ? ds[ds.length - 1] : S.trip.end_date) : [];
  return { bal, pc, total, cat, day, range, pays: M.settle(bal) };
}
function tabReport() {
  const s = stats();
  if (!S.exps.length) return `<div class="empty">Add some expenses to see the report.</div>`;
  const max = Math.max(...Object.values(s.cat));
  return `<div class="card"><div class="muted">Total trip cost</div><h1>${fmt(s.total)}</h1></div>
  <h3>Paid vs consumed</h3>${S.members.map((m) => { const x = s.pc[m.id] || { paid: 0, consumed: 0 }; return `<div class="card"><div class="row between"><b>${esc(m.name)}</b>
    <span class="${s.bal[m.id] > 0 ? "pos" : s.bal[m.id] < 0 ? "neg" : "muted"}">net ${s.bal[m.id] >= 0 ? "+" : "−"}${fmt(Math.abs(s.bal[m.id]))}</span></div>
    <div class="row between muted"><span>Paid ${fmt(x.paid)}</span><span>Consumed (their share) ${fmt(x.consumed)}</span></div></div>`; }).join("")}
  <h3>By category</h3><div class="card"><canvas id="c1"></canvas>${Object.entries(s.cat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="row between" style="margin-top:6px"><span>${k}</span><b>${fmt(v)}</b></div><div class="bar"><i style="width:${(v / max) * 100}%"></i></div>`).join("")}</div>
  <h3>Day-wise spending</h3><div class="card"><canvas id="c2"></canvas></div>
  <h3>${S.trip.status === "closed" ? "Final settlement" : "Settlement preview"}</h3>${settleHtml(s.pays)}
  ${s.pays.length ? `<div class="row end"><button data-act="copy" data-v="${esc(waText(s))}">Copy</button><button class="primary" data-act="wa">Share on WhatsApp</button></div>` : ""}`;
}
const plain = (id) => (S.members.find((m) => m.id === id)?.name ?? "?");
const waText = (s) => `*${S.trip.name} — settlement*\n` + s.pays.map((p) => `• ${plain(p.from)} pays ${plain(p.to)} ${fmt(p.amount)}`).join("\n") + `\nTotal trip cost: ${fmt(s.total)}`;
function drawCharts() {
  if (!window.Chart || !$("#c1")) return; const s = stats();
  S.charts.push(new Chart($("#c1"), { type: "doughnut", data: { labels: Object.keys(s.cat), datasets: [{ data: Object.values(s.cat).map((v) => v / 100), backgroundColor: ["#1a1464", "#ff8a2b", "#13885a", "#c93a3a", "#7a6ff0", "#9a98b5"] }] }, options: { plugins: { legend: { position: "bottom" } } } }));
  S.charts.push(new Chart($("#c2"), { type: "bar", data: { labels: s.range.map((d) => d.slice(5)), datasets: [{ label: S.trip.currency, data: s.range.map((d) => (s.day[d] || 0) / 100), backgroundColor: "#ff8a2b" }] }, options: { plugins: { legend: { display: false } } } }));
}

/* ---------- demo trip ---------- */
async function demo() {
  toast("Building demo trip…"); const t0 = addDays(today(), -5), D = (n) => addDays(t0, n);
  const id = await rpc("create_trip", { p: { name: "Rajasthan Trip (demo)", origin: "Delhi", destination: "Udaipur", start_date: D(0), end_date: D(5), currency: "INR", my_name: "Aman" } });
  const mem = {}; mem.Aman = must(await sb.from("members").select("id").eq("trip_id", id).eq("user_id", S.uid).single()).id;
  for (const [n, d] of [["Riya", D(0)], ["Karan", D(0)], ["Neha", D(3)]]) mem[n] = await rpc("add_member", { p_trip: id, p_name: n, p_day: d });
  const st = must(await sb.from("stops").select("*").eq("trip_id", id).order("position")), ids = [st[0].id];
  for (const [n, mode] of [["Jaipur", "cab"], ["Ajmer", "car"], ["Pushkar", "bus"]]) {
    const r = must(await sb.from("stops").insert({ trip_id: id, name: n, position: 9 + ids.length, mode_to_next: { cab: "car", car: "car", bus: "bus" }[mode] }).select().single()); ids.push(r.id); }
  ids.push(st[1].id); await rpc("reorder_stops", { p_trip: id, p_ids: ids });
  must(await sb.from("stops").update({ mode_to_next: "train" }).eq("id", st[0].id));
  const ex = async (title, rupees, cat, day, payer, who, fixed) => { const amount = rupees * 100, eid = crypto.randomUUID(), sh = M.splitEqual(amount, who.map((w) => mem[w]), eid);
    await rpc("add_expense", { p: { id: eid, trip_id: id, title, amount, category: cat, day, paid_by: mem[payer], split_type: "equal", is_fixed: !!fixed, shares: Object.entries(sh).map(([member_id, amount]) => ({ member_id, amount })) } }); };
  const three = ["Aman", "Riya", "Karan"], four = [...three, "Neha"];
  await ex("Jaipur hotel booking", 9000, "stay", D(1), "Aman", three, true);
  await ex("Dinner in Jaipur", 2400, "food", D(1), "Riya", three);
  await ex("Cab to Ajmer", 3000, "transport", D(2), "Aman", three);
  await ex("Scooter rental", 1200, "transport", D(3), "Karan", four);
  await ex("Fort tickets", 1600, "activities", D(4), "Neha", four);
  location.hash = "#t=" + id; toast("Demo trip ready — Neha joined on Day 4 and isn't charged for earlier costs");
}

/* ---------- events ---------- */
const acts = {
  new: newDialog, join: () => joinDialog(), demo, expense: expenseDialog,
  tab: (d) => { S.tab = d.v; render(); }, copy: async (d) => { await navigator.clipboard.writeText(d.v); toast("Copied"); },
  wa: () => window.open("https://wa.me/?text=" + encodeURIComponent(waText(stats())), "_blank"),
  delexp: async (d) => { if (confirm("Delete this expense?")) { await rpc("delete_expense", { p_id: d.id }); loadTrip(S.trip.id, true); } },
  addstop: (d) => stopDialog(null, +d.after), editstop: (d) => stopDialog(+d.i),
  delstop: async (d) => { const s = S.stops[+d.i]; if (!confirm(`Remove ${s.name}?`)) return; must(await sb.from("stops").delete().eq("id", s.id));
    await rpc("reorder_stops", { p_trip: S.trip.id, p_ids: S.stops.filter((x) => x.id !== s.id).map((x) => x.id) }); loadTrip(S.trip.id, true); },
  up: (d) => moveStop(+d.i, +d.i - 1), down: (d) => moveStop(+d.i, +d.i + 1),
  addmember: () => dialog(`<h2>Add person</h2><label>Name</label><input name="n" required><label>Joined on</label><input type="date" name="d" value="${today()}" required>`,
    async (f) => { await rpc("add_member", { p_trip: S.trip.id, p_name: f.get("n"), p_day: f.get("d") }); loadTrip(S.trip.id, true); }),
  left: (d) => { const m = S.members.find((x) => x.id === d.id); dialog(`<h2>${esc(m.name)} left the trip</h2><p class="muted">They won't be charged for expenses dated after this day (this day is still included).</p><label>Last day on trip</label><input type="date" name="d" value="${today()}" required>`,
    (f) => updMember(m.id, f.get("d"), m.role)); },
  rejoin: (d) => updMember(d.id, null, S.members.find((x) => x.id === d.id).role),
  role: (d) => { const m = S.members.find((x) => x.id === d.id); return updMember(m.id, m.left_day, m.role === "admin" ? "member" : "admin"); },
  close: async () => { if (confirm("Close the trip? This locks all edits and cannot be undone.")) { await rpc("close_trip", { p_trip: S.trip.id }); S.tab = "report"; loadTrip(S.trip.id, true); } },
};
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) return $("#dlg").close();
  const el = e.target.closest("[data-act]"); if (el) guard(() => acts[el.dataset.act](el.dataset));
});
document.addEventListener("change", (e) => {
  const sel = e.target.closest("select[data-mode]");
  if (sel) guard(async () => { must(await sb.from("stops").update({ mode_to_next: sel.value || null }).eq("id", sel.dataset.mode)); toast("Travel mode saved"); loadTrip(S.trip.id, true); });
});
init();
