"use strict";
// Pure functions: turn football-data.org matches into the data the site needs for one gameweek.
const NAMES = [["Coventry","Coventry"],["Ipswich","Ipswich"],["Aston Villa","Aston Villa"],["Arsenal","Arsenal"],["Bournemouth","Bournemouth"],["Brentford","Brentford"],["Brighton","Brighton"],["Chelsea","Chelsea"],["Crystal Palace","Crystal Palace"],["Everton","Everton"],["Fulham","Fulham"],["Hull","Hull City"],["Leeds","Leeds"],["Liverpool","Liverpool"],["Manchester City","Man City"],["Manchester United","Man United"],["Newcastle","Newcastle"],["Nottingham","Nottm Forest"],["Sunderland","Sunderland"],["Tottenham","Tottenham"]];
const short = n => { const f = NAMES.find(([k]) => (n || "").includes(k)); return f ? f[1] : n; };
const sum = (a, i) => a.reduce((s, x) => s + x[i], 0);

function euroRates(EU) {
  const out = {};
  for (const [t, g] of Object.entries(EU)) {
    const r = g.slice(-2), e = g.slice(0, -2);
    out[t] = { a: .6 * sum(r, 0) / 2 + .4 * sum(e, 0) / e.length, d: .6 * sum(r, 1) / 2 + .4 * sum(e, 1) / e.length };
  }
  return out;
}

const fDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" });
const fParts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function israelKO(utc) {
  const d = new Date(utc), p = {};
  fParts.formatToParts(d).forEach(x => p[x.type] = x.value);
  return [fDate.format(d) + "T" + p.hour + ":" + p.minute, p.weekday + " " + p.day + " " + p.month + " \u00b7 " + p.hour + ":" + p.minute, utc];
}

const done = m => m.status === "FINISHED" && m.score && m.score.fullTime && m.score.fullTime.home != null && m.score.fullTime.away != null;
function busy(matches, now) {
  return matches.some(m => { const t = Date.parse(m.utcDate); return m.status === "IN_PLAY" || m.status === "PAUSED" || (now > t - 30 * 60e3 && now < t + 3 * 3600e3); });
}
function h2hFor(hist, home, away) {
  let p = 0, hg = 0, ag = 0;
  for (const m of hist) {
    if (!done(m)) continue;
    const h = short(m.homeTeam.name), a = short(m.awayTeam.name), s = m.score.fullTime;
    if (h === home && a === away) { p++; hg += s.home; ag += s.away; }
    else if (h === away && a === home) { p++; hg += s.away; ag += s.home; }
  }
  return [p, hg, ag];
}

// ---- Opponent-quality adjustment (lightweight, ~5% max shift) ----
const CAP = 3;          // goals counted per team per match
const BLEND = 0.15;     // share of opponent-adjusted goals (85% raw)
const PASSES = 2;       // adjustment passes
const LOW_ATT = 0.90;   // both adjusted attack ratings below this: dampen
const DAMP = 0.95;      // multiplier for both teams' goal data

const clampR = r => Math.min(1.8, Math.max(0.5, r));
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;

// rec: { team: [{gf, ga, home, opp}] }. Returns per-game blended goals plus adjusted attack ratings.
function adjust(rec) {
  const teams = Object.keys(rec);
  const cap = {};
  let rawTotal = 0, capTotal = 0, n = 0;
  for (const t of teams) {
    cap[t] = rec[t].map(x => ({ gf: Math.min(x.gf, CAP), ga: Math.min(x.ga, CAP), opp: x.opp }));
    for (let i = 0; i < cap[t].length; i++) { rawTotal += rec[t][i].gf; capTotal += cap[t][i].gf; n++; }
  }
  // Capping removes goals from the whole league; scale back up so the league's average goal level is unchanged
  // (only the blowout skew between teams is reduced, not the overall goals per game).
  const lvl = capTotal ? rawTotal / capTotal : 1;
  for (const t of teams) for (const x of cap[t]) { x.gf *= lvl; x.ga *= lvl; }
  const lg = n ? rawTotal / n : 0;
  const ratings = cur => { // attack = goals scored vs league average, defence = goals conceded vs league average
    const att = {}, def = {};
    for (const t of teams) {
      att[t] = lg ? clampR(mean(cur[t].map(x => x.gf)) / lg) : 1;
      def[t] = lg ? clampR(mean(cur[t].map(x => x.ga)) / lg) : 1;
    }
    return { att, def };
  };
  let R = ratings(cap), adj = cap;
  for (let p = 0; p < PASSES; p++) {
    const next = {};
    let tot = 0, cnt = 0;
    for (const t of teams) {
      next[t] = cap[t].map(x => {
        const oa = R.att[x.opp], od = R.def[x.opp];
        return { gf: x.gf / (od || 1), ga: x.ga / (oa || 1), opp: x.opp };
      });
      for (const x of next[t]) { tot += x.gf; cnt++; }
    }
    const k = tot ? (lg * cnt) / tot : 1; // keep the league's overall goal level unchanged
    for (const t of teams) for (const x of next[t]) { x.gf *= k; x.ga *= k; }
    adj = next;
    R = ratings(adj);
  }
  const blended = {};
  for (const t of teams) blended[t] = rec[t].map((x, i) => ({
    gf: (1 - BLEND) * cap[t][i].gf + BLEND * adj[t][i].gf,
    ga: (1 - BLEND) * cap[t][i].ga + BLEND * adj[t][i].ga,
    home: x.home
  }));
  return { blended, att: R.att };
}

// all: this season's matches. hist: finished matches of earlier seasons (may be empty). n: gameweek (matchday).
function buildGameweek(all, n, hist, cfg, now) {
  const fx = all.filter(m => m.matchday === n && m.status !== "POSTPONED" && m.status !== "CANCELLED");
  const prior = all.filter(m => done(m) && m.matchday < n).sort((a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate));
  const rec = {};
  for (const m of prior) {
    const h = short(m.homeTeam.name), a = short(m.awayTeam.name), s = m.score.fullTime;
    (rec[h] = rec[h] || []).push({ gf: s.home, ga: s.away, home: true, opp: a });
    (rec[a] = rec[a] || []).push({ gf: s.away, ga: s.home, home: false, opp: h });
  }
  const adjd = adjust(rec), brec = adjd.blended;
  const T = {}, games = {}, raw = {}, F = [], KO = {}, final = {};
  let played = 0;
  const histAll = (hist || []).concat(prior);
  for (const m of fx) {
    const H = short(m.homeTeam.name), A = short(m.awayTeam.name);
    // both teams weak in attack (adjusted): small dampening of their goal data, so expected goals drop ~4-5%
    const damp = (adjd.att[H] != null && adjd.att[A] != null && adjd.att[H] < LOW_ATT && adjd.att[A] < LOW_ATT) ? DAMP : 1;
    for (const [t, home] of [[H, true], [A, false]]) {
      const L = (brec[t] || []).map(x => ({ gf: x.gf * damp, ga: x.ga * damp, home: x.home })), l5 = L.slice(-5).map(x => [x.gf, x.ga]), v = L.filter(x => x.home === home).slice(-3).map(x => [x.gf, x.ga]);
      const k = v.length && v.length < 3 ? 3 / v.length : 1; // site divides venue totals by 3
      T[t] = [L.reduce((s, x) => s + x.gf, 0), L.reduce((s, x) => s + x.ga, 0), sum(l5, 0), sum(l5, 1), sum(v, 0) * k, sum(v, 1) * k];
      games[t] = L.map(x => [x.gf, x.ga]).reverse();
      raw[t] = (rec[t] || []).map(x => [x.gf, x.ga]).reverse(); // real scorelines, used for form
      played = Math.max(played, L.length);
    }
    const [p, hg, ag] = h2hFor(histAll, H, A);
    F.push([H, A, p, hg, ag]);
    KO[H] = israelKO(m.utcDate);
    if (done(m) && now >= Date.parse(m.utcDate) + 135 * 60e3) final[H] = [String(m.score.fullTime.home), String(m.score.fullTime.away)];
  }
  // Bets for gameweek n open 2h15 after the LAST match of gameweek n-1 kicks off (null when there is no earlier gameweek in the data).
  const prevFx = all.filter(m => m.matchday === n - 1 && m.status !== "POSTPONED" && m.status !== "CANCELLED");
  const unlockAt = prevFx.length ? new Date(Math.max(...prevFx.map(m => Date.parse(m.utcDate))) + 135 * 60e3).toISOString() : null;
  return { matchday: n, T, F, KO, games, raw, final, unlockAt, played, euro: euroRates(cfg.euro), fat: (cfg.fatigue || {})[n] || [], fixtures: fx.length, generatedAt: new Date(now).toISOString() };
}
module.exports = { short, euroRates, israelKO, busy, h2hFor, buildGameweek, done };
