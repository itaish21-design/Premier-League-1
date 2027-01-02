"use strict";
// The Odds API: three snapshots per gameweek (open, mid, final), kept in Upstash Redis so restarts and deploys never refetch.
const fs = require("fs"), path = require("path");
const engine = require("./engine.js");
const BASE = "https://api.the-odds-api.com/v4/sports/soccer_epl";
const H = 3600e3;
const live = m => m.status !== "POSTPONED" && m.status !== "CANCELLED";

function windows(all, n) {
  const ko = gw => all.filter(m => m.matchday === gw && live(m)).map(m => Date.parse(m.utcDate));
  const prev = ko(n - 1), cur = ko(n);
  return {
    unlock: prev.length ? Math.max(...prev) + 135 * 60e3 : null,
    mid: cur.length ? Math.min(...cur) - 48 * H : null,
    pre: cur.length ? Math.min(...cur) - 1 * H : null,
    first: cur.length ? Math.min(...cur) : null,
    last: cur.length ? Math.max(...cur) : null
  };
}
function target(w, now) {
  if (w.unlock === null || w.pre === null || now < w.unlock) return "waiting";
  if (w.pre <= w.unlock || now >= w.pre) return "final";
  return now >= w.mid ? "mid" : "open";
}

async function redis(...cmd) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("odds storage (Upstash Redis) is not connected");
  const r = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + token }, body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error("odds storage returned " + r.status);
  return (await r.json()).result;
}

// The model is read from index.html, so the server and the site can never disagree on the picks.
function picksFor(data) {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const code = html.split("/*MODEL-START*/")[1].split("/*MODEL-END*/")[0];
  const { model, picks } = new Function(code + ";return{model,picks}")();
  const out = {};
  for (const f of data.F) out[f[0]] = picks(model(f, data)).map(x => x.t);
  return out;
}

async function api(url) {
  const r = await fetch(BASE + url + "&oddsFormat=decimal&apiKey=" + encodeURIComponent(process.env.ODDS_API_KEY));
  if (!r.ok) throw new Error("The Odds API returned " + r.status); // never include the URL: it holds the key
  return r.json();
}

// First preferred bookmaker that has the price, otherwise the median of all bookmakers.
function price(books, keys, match, prefer) {
  const get = b => {
    for (const m of b.markets || []) if (keys.includes(m.key)) { const o = m.outcomes.find(match); if (o) return o.price; }
  };
  for (const k of prefer) { const b = books.find(x => x.key === k), p = b && get(b); if (p > 1) return p.toFixed(2); }
  const a = books.map(get).filter(p => p > 1).sort((x, y) => x - y), i = a.length >> 1;
  return a.length ? (a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2).toFixed(2) : null;
}

// Fair (no-margin) double chance price from one bookmaker's three h2h prices.
function derivedDC(books, ev, team, prefer) {
  const ordered = [...prefer.map(k => books.find(b => b.key === k)).filter(Boolean), ...books];
  for (const b of ordered) {
    const m = (b.markets || []).find(x => x.key === "h2h");
    if (!m || m.outcomes.length !== 3) continue;
    const inv = name => 1 / m.outcomes.find(o => o.name === name).price;
    const sumAll = m.outcomes.reduce((s, o) => s + 1 / o.price, 0);
    return (sumAll / (inv(team) + inv("Draw"))).toFixed(2);
  }
  return null;
}

async function fetchSnapshot(data, prefer, old, now) {
  const odds = Object.assign({}, old), derived = [];
  const picks = picksFor(data);
  const slate = await api("/odds?regions=eu&markets=h2h,totals");
  for (const [home, away] of data.F) {
    // Started matches return in-play prices, so they keep the earlier snapshot.
    const ev = slate.find(e => engine.short(e.home_team) === home && engine.short(e.away_team) === away && Date.parse(e.commence_time) > now);
    if (!ev) continue;
    const books = ev.bookmakers || [];
    const fresh = new Set(); // prices set in this refresh; the bulk price wins over a later alternate line
    const put = (tip, v) => { const id = home + "|" + tip; if (v && !fresh.has(id)) { odds[id] = v; fresh.add(id); } };
    const goals = bk => {
      for (const side of ["Over", "Under"]) for (const pt of [1.5, 2.5, 3.5, 4.5])
        put(`${side} ${pt} in this game`, price(bk, ["totals", "alternate_totals"], o => o.name === side && o.point === pt, prefer));
    };
    put(home + " to win", price(books, ["h2h"], o => o.name === ev.home_team, prefer));
    put(away + " to win", price(books, ["h2h"], o => o.name === ev.away_team, prefer));
    goals(books);
    const tips = picks[home] || [];
    const need = tips.some(t => /Both teams|or draw/.test(t) || (/in this game/.test(t) && (!/ 2\.5 /.test(t) || !fresh.has(home + "|" + t))));
    if (!need) continue;
    const more = (await api(`/events/${ev.id}/odds?regions=eu&markets=btts,double_chance,alternate_totals`)).bookmakers || [];
    goals(more);
    for (const s of ["Yes", "No"]) put("Both teams to score: " + s.toUpperCase(), price(more, ["btts"], o => o.name === s, prefer));
    for (const [team, full] of [[home, ev.home_team], [away, ev.away_team]]) {
      let v = price(more, ["double_chance"], o => /draw/i.test(o.name) && o.name.includes(full), prefer);
      if (!v && (v = derivedDC(books, ev, full, prefer))) derived.push(home + "|" + team + " to win or draw");
      put(team + " to win or draw", v);
    }
  }
  return { odds, derived };
}

async function forGameweek(all, n, data, cfg, now) {
  const w = windows(all, n), want = target(w, now);
  const iso = t => t === null ? null : new Date(t).toISOString();
  const out = { oddsApi: true, odds: {}, oddsFetchedAt: null, oddsWindow: "waiting", preKickoffRefreshAt: iso(w.pre) };
  if (want === "waiting") return out;
  const key = "pledge:odds:" + cfg.season + ":gw" + n;
  const use = s => { if (s) Object.assign(out, { odds: s.odds, oddsDerived: s.derived, oddsFetchedAt: s.fetchedAt, oddsWindow: s.window }); };
  try {
    const raw = await redis("GET", key), saved = raw ? JSON.parse(raw) : null;
    use(saved);
    const rank = { open: 1, mid: 2, final: 3 };
    // A "final" snapshot taken before the 1-hour mark (a fixture time changed since) must not block the real one.
    const early = saved && saved.window === "final" && Date.parse(saved.fetchedAt) < w.pre;
    if (saved && (early ? rank.mid : rank[saved.window]) >= rank[want]) return out;
    if (now >= w.last) { out.oddsWindow = "final"; return out; } // everything has kicked off: nothing pre-match left
    // Wait for every GW n-1 result (max 6h), so the picks are computed on complete stats.
    const unfinished = all.some(m => m.matchday === n - 1 && live(m) && !engine.done(m, now));
    if (!saved && unfinished && now < w.unlock + 6 * H) return out;
    if (!process.env.ODDS_API_KEY) throw new Error("ODDS_API_KEY is not set in Vercel");
    // One fetch at a time, and after a failure wait 10 minutes. At most 3 attempts per window.
    if (await redis("SET", key + ":lock", "1", "NX", "EX", 600) !== "OK") return out;
    const tries = await redis("INCR", key + ":tries:" + want);
    if (tries > 3) throw new Error("odds fetch failed 3 times for this window");
    const snap = await fetchSnapshot(data, cfg.bookmakers, saved && saved.odds, now);
    if (!Object.keys(snap.odds).length) throw new Error("no odds listed yet");
    Object.assign(snap, { window: want, fetchedAt: iso(now) });
    await redis("SET", key, JSON.stringify(snap));
    use(snap);
  } catch (e) { out.oddsError = String(e.message || e); }
  return out;
}

// Backup for results: when football-data.org is late, take completed scores from The Odds API.
// At most one call every 30 minutes (2 credits each), and only while a finished match has no score.
async function fillScores(data, cfg, now) {
  const missing = data.F.filter(([h]) => !data.final[h] && data.KO[h] && now >= Date.parse(data.KO[h][2]) + 135 * 60e3);
  if (!missing.length || !process.env.ODDS_API_KEY) return false;
  if (await redis("SET", "pledge:scores:" + cfg.season + ":lock", "1", "NX", "EX", 1800) !== "OK") return false;
  const r = await fetch(BASE + "/scores/?daysFrom=3&apiKey=" + encodeURIComponent(process.env.ODDS_API_KEY));
  if (!r.ok) throw new Error("The Odds API scores returned " + r.status);
  const list = await r.json();
  let added = false;
  for (const [home, away] of missing) {
    const ev = list.find(e => e.completed && e.scores && engine.short(e.home_team) === home && engine.short(e.away_team) === away &&
      Math.abs(Date.parse(e.commence_time) - Date.parse(data.KO[home][2])) < 12 * H);
    if (!ev) continue;
    const goals = t => (ev.scores.find(s => s.name === t) || {}).score;
    const hg = goals(ev.home_team), ag = goals(ev.away_team);
    if (hg != null && ag != null) { data.final[home] = [String(hg), String(ag)]; added = true; }
  }
  return added;
}

// Seconds the CDN may hold the answer: up to the next moment something can change, at most 6 hours.
function cdnSeconds(all, n, data, now) {
  const w = windows(all, n);
  if (data.oddsError) return 60;
  if (data.fixtures && Object.keys(data.final).length === data.fixtures) return 6 * 3600;
  if (w.first !== null && now >= w.first - 30 * 60e3) return engine.busy(all, now) ? 60 : 900;
  if (data.oddsWindow === "waiting" && w.unlock !== null && now >= w.unlock) return 60;
  const next = [w.unlock, w.mid, w.pre, w.first && w.first - 30 * 60e3].filter(t => t && t > now);
  return Math.max(30, Math.floor(Math.min(6 * H, ...next.map(t => t - now)) / 1000));
}
module.exports = { windows, target, forGameweek, fillScores, cdnSeconds, redis };
