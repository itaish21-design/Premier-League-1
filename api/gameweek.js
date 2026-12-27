"use strict";
// Vercel serverless function: GET /api/gameweek?n=14
// Calls football-data.org with your token (kept in the FOOTBALL_DATA_TOKEN setting), respects its rate limit,
// caches responses, and returns the data the site needs for one gameweek. Odds for GW17+ come from lib/odds.js.
const engine = require("../lib/engine.js");
const cfg = require("../lib/config.js");
const odds = require("../lib/odds.js");
const access = require("./_lib/supabaseAdmin.js");
const BASE = "https://api.football-data.org/v4";
const state = { rl: { remaining: 10, resetAt: 0 }, cache: {}, inflight: {}, fail: {} };
const _reset = () => { state.rl = { remaining: 10, resetAt: 0 }; state.cache = {}; state.inflight = {}; state.fail = {}; };
const rateErr = msg => Object.assign(new Error(msg), { code: "RATE" });

// One request to football-data.org, with rate-limit protection (free plan: 10 requests/minute).
async function fd(path) {
  const now = Date.now();
  if (state.rl.remaining <= 2 && now < state.rl.resetAt) throw rateErr("rate-limit guard");
  const r = await fetch(BASE + path, { headers: { "X-Auth-Token": process.env.FOOTBALL_DATA_TOKEN } });
  const rem = r.headers.get("x-requests-available-minute"), rst = r.headers.get("x-requestcounter-reset");
  if (rem !== null) state.rl.remaining = +rem;
  if (rst !== null) state.rl.resetAt = Date.now() + (+rst) * 1000;
  if (r.status === 429) {
    const wait = +(r.headers.get("retry-after") || rst || 60);
    state.rl = { remaining: 0, resetAt: Date.now() + wait * 1000 };
    throw rateErr("429 from football-data.org");
  }
  if (!r.ok) throw new Error("football-data.org returned " + r.status);
  return r.json();
}

// Cache with request de-duplication; if a refresh fails, serve the stale copy.
async function load(key, loader) {
  if (state.inflight[key]) return state.inflight[key];
  const p = (async () => {
    try { const data = await loader(); state.cache[key] = { data, ts: Date.now() }; return data; }
    catch (e) { if (state.cache[key]) return state.cache[key].data; throw e; }
    finally { delete state.inflight[key]; }
  })();
  state.inflight[key] = p;
  return p;
}

async function getCurrent() {
  const now = Date.now(), c = state.cache.cur;
  // 60 s while a match is in play or about to start, otherwise 15 minutes
  const ttl = c ? (engine.busy(c.data.matches || [], now) ? 60e3 : 15 * 60e3) : 0;
  if (c && now - c.ts < ttl) return c.data;
  return load("cur", () => fd(`/competitions/PL/matches?season=${cfg.season}`));
}

// Earlier seasons are only used for head-to-head; cached for a week. Failures are tolerated (head-to-head becomes 0 games).
async function getHistory() {
  const out = [];
  for (const y of cfg.historySeasons) {
    const key = "h" + y, c = state.cache[key], now = Date.now();
    if (c && now - c.ts < 7 * 24 * 3600e3) { out.push(...c.data); continue; }
    if (state.fail[y] && now - state.fail[y] < 10 * 60e3) continue;
    if (state.rl.remaining < 4 && now < state.rl.resetAt) continue; // keep requests free for live data
    try {
      const d = await load(key, async () => (await fd(`/competitions/PL/matches?season=${y}&status=FINISHED`)).matches || []);
      out.push(...d);
    } catch (e) { state.fail[y] = Date.now(); }
  }
  return out;
}

async function handler(req, res) {
  try {
    if (!process.env.FOOTBALL_DATA_TOKEN) return res.status(500).json({ error: "FOOTBALL_DATA_TOKEN is not set in Vercel" });
    const n = parseInt((req.query || {}).n, 10);
    if (!(n >= 1 && n <= 38)) return res.status(400).json({ error: "n must be between 1 and 38" });
    const cur = await getCurrent(), all = cur.matches || [];
    // Finished gameweeks stay public (Results page). Anything with an unplayed match needs access.
    const open = all.some(m => m.matchday === n && !["FINISHED", "POSTPONED", "CANCELLED"].includes(m.status));
    if (open && !req.internal) {
      res.setHeader("Cache-Control", "private, no-store");
      const user = await access.getUserFromRequest(req);
      if (!user) return res.status(401).json({ error: "locked", reason: "logged_out" });
      const a = await access.checkAccess(user.id, n);
      if (!a.hasAccess || n !== access.liveGW(all))
        return res.status(403).json({ error: "locked", reason: a.isSeasonEnded ? "season_ended" : a.hasAccess ? "not_live" : "locked" });
    }
    const hist = await getHistory();
    const data = engine.buildGameweek(all, n, hist, cfg, Date.now());
    const useOdds = n >= cfg.oddsFromGameweek;
    if (useOdds) Object.assign(data, await odds.forGameweek(all, n, data, cfg, Date.now()));
    const ttl = useOdds ? odds.cdnSeconds(all, n, data, Date.now()) : engine.busy(all, Date.now()) ? 60 : 900;
    res.setHeader("Cache-Control", open ? "private, no-store" : `public, s-maxage=${ttl}, stale-while-revalidate=60`);
    return res.status(200).json(data);
  } catch (e) {
    if (e.code === "RATE") { res.setHeader("Retry-After", "30"); return res.status(503).json({ error: "Rate limit protection: please try again in about 30 seconds." }); }
    return res.status(502).json({ error: String(e.message || e) });
  }
}
module.exports = handler;
module.exports._reset = _reset;
module.exports._state = state;
module.exports.getCurrent = getCurrent;
