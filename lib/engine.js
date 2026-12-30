"use strict";
const NAMES = [["Coventry","Coventry"],["Ipswich","Ipswich"],["Aston Villa","Aston Villa"],["Arsenal","Arsenal"],["Bournemouth","Bournemouth"],["Brentford","Brentford"],["Brighton","Brighton"],["Chelsea","Chelsea"],["Crystal Palace","Crystal Palace"],["Everton","Everton"],["Fulham","Fulham"],["Hull","Hull City"],["Leeds","Leeds"],["Liverpool","Liverpool"],["Manchester City","Man City"],["Manchester United","Man United"],["Newcastle","Newcastle"],["Nottingham","Nottm Forest"],["Sunderland","Sunderland"],["Tottenham","Tottenham"]];
const short = n => { const f = NAMES.find(([k]) => (n || "").includes(k)); return f ? f[1] : n; };
const sum = (a, i) => a.reduce((s, x) => s + x[i], 0);

const SCORE_DELAY_MS = 135 * 60e3;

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

const done = (m, now = Date.now()) => {
  if (!m || m.status !== "FINISHED") return false;
  if (!m.score || !m.score.fullTime || m.score.fullTime.home == null || m.score.fullTime.away == null) return false;
  const ko = Date.parse(m.utcDate);
  if (!Number.isFinite(ko)) return false;
  return now >= ko + SCORE_DELAY_MS;
};

function busy(matches, now) {
  return matches.some(m => { const t = Date.parse(m.utcDate); return m.status === "IN_PLAY" || m.status === "PAUSED" || (now > t - 30 * 60e3 && now < t + 3 * 3600e3); });
}

function h2hFor(hist, home, away, now = Date.now()) {
  let p = 0, hg = 0, ag = 0;
  for (const m of hist) {
    if (!done(m, now)) continue;
    const h = short(m.homeTeam.name), a = short(m.awayTeam.name), s = m.score.fullTime;
    if (h === home && a === away) { p++; hg += s.home; ag += s.away; }
    else if (h === away && a === home) { p++; hg += s.away; ag += s.home; }
  }
  return [p, hg, ag];
}

const CAP = 3;
const BLEND = 0.15;
const PASSES = 2;
const LOW_ATT = 0.90;
const DAMP = 0.95;

const clampR = r => Math.min(1.8, Math.max(0.5, r));
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;

function adjust(rec, blend = BLEND) {
  const teams = Object.keys(rec);
  const cap = {};
  let rawTotal = 0, capTotal = 0, n = 0;
  for (const t of teams) {
    cap[t] = rec[t].map(x => ({ gf: Math.min(x.gf, CAP), ga: Math.min(x.ga, CAP), opp: x.opp }));
    for (let i = 0; i < cap[t].length; i++) { rawTotal += rec[t][i].gf; capTotal += cap[t][i].gf; n++; }
  }
  const lvl = capTotal ? rawTotal / capTotal : 1;
  for (const t of teams) for (const x of cap[t]) { x.gf *= lvl; x.ga *= lvl; }
  const lg = n ? rawTotal / n : 0;
  const ratings = cur => {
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
    const k = tot ? (lg * cnt) / tot : 1;
    for (const t of teams) for (const x of next[t]) { x.gf *= k; x.ga *= k; }
    adj = next;
    R = ratings(adj);
  }
  const blended = {};
  for (const t of teams) blended[t] = rec[t].map((x, i) => ({
    gf: (1 - blend) * cap[t][i].gf + blend * adj[t][i].gf,
    ga: (1 - blend) * cap[t][i].ga + blend * adj[t][i].ga,
    home: x.home,
    opp: x.opp
  }));
  return { blended, att: R.att };
}

function buildGameweek(all, n, hist, cfg, now) {
  const ts = typeof now === "number" && Number.isFinite(now) ? now : Date.now();
  const fx = all.filter(m => m.matchday === n && m.status !== "POSTPONED" && m.status !== "CANCELLED");
  const prior = all.filter(m => done(m, ts) && m.matchday < n).sort((a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate));
  const rec = {};
  for (const m of prior) {
    const h = short(m.homeTeam.name), a = short(m.awayTeam.name), s = m.score.fullTime;
    (rec[h] = rec[h] || []).push({ gf: s.home, ga: s.away, home: true, opp: a });
    (rec[a] = rec[a] || []).push({ gf: s.away, ga: s.home, home: false, opp: h });
  }
  // From GW19 the browser model does the full opponent adjustment, so the 15% blend here is switched off.
  const adjd = adjust(rec, n >= 19 ? 0 : BLEND), brec = adjd.blended;
  const T = {}, games = {}, raw = {}, F = [], KO = {}, final = {};
  let played = 0;
  const histAll = (hist || []).concat(prior);
  for (const m of fx) {
    const H = short(m.homeTeam.name), A = short(m.awayTeam.name);
    const damp = (adjd.att[H] != null && adjd.att[A] != null && adjd.att[H] < LOW_ATT && adjd.att[A] < LOW_ATT) ? DAMP : 1;
    for (const [t, home] of [[H, true], [A, false]]) {
      const L = (brec[t] || []).map(x => ({ gf: x.gf * damp, ga: x.ga * damp, home: x.home, opp: x.opp })), l5 = L.slice(-5).map(x => [x.gf, x.ga]), v = L.filter(x => x.home === home).slice(-3).map(x => [x.gf, x.ga]);
      const k = v.length && v.length < 3 ? 3 / v.length : 1;
      T[t] = [L.reduce((s, x) => s + x.gf, 0), L.reduce((s, x) => s + x.ga, 0), sum(l5, 0), sum(l5, 1), sum(v, 0) * k, sum(v, 1) * k];
      games[t] = L.map(x => [x.gf, x.ga, x.opp, x.home]).reverse();
      raw[t] = (rec[t] || []).map(x => [x.gf, x.ga]).reverse();
      played = Math.max(played, L.length);
    }
    const [p, hg, ag] = h2hFor(histAll, H, A, ts);
    F.push([H, A, p, hg, ag]);
    KO[H] = israelKO(m.utcDate);
    if (done(m, ts)) {
      final[H] = [String(m.score.fullTime.home), String(m.score.fullTime.away)];
    }
  }
  // GW19+: include clubs with no fixture this week, so all 20 can be rated.
  if (n >= 19) for (const t in brec) if (!games[t]) {
    games[t] = brec[t].map(x => [x.gf, x.ga, x.opp, x.home]).reverse();
    raw[t] = rec[t].map(x => [x.gf, x.ga]).reverse();
  }
  const prevFx = all.filter(m => m.matchday === n - 1 && m.status !== "POSTPONED" && m.status !== "CANCELLED");
  const unlockAt = prevFx.length ? new Date(Math.max(...prevFx.map(m => Date.parse(m.utcDate))) + SCORE_DELAY_MS).toISOString() : null;
  // Current gameweek as reported by football-data.org (season.currentMatchday on each match)
  const cm = all.map(m => m.season && +m.season.currentMatchday).filter(x => x >= 1 && x <= 38);
  const current = cm.length ? Math.max(...cm) : null;
  return { matchday: n, current, T, F, KO, games, raw, final, unlockAt, played, euro: euroRates(cfg.euro), fat: (cfg.fatigue || {})[n] || [], fixtures: fx.length, generatedAt: new Date(ts).toISOString() };
}
module.exports = { short, euroRates, israelKO, busy, h2hFor, buildGameweek, done };
