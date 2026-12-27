"use strict";
// Server only: the service role key never goes to the browser.
const { createClient } = require("@supabase/supabase-js");
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
let client;
const admin = () => client || (client = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }));

// First gameweek from the current one that still has an unplayed match.
function liveGW(all) {
  const cur = Math.max(1, ...all.map(m => (m.season && +m.season.currentMatchday) || 1));
  const open = all.filter(m => m.matchday >= cur && !["FINISHED", "POSTPONED", "CANCELLED"].includes(m.status));
  return open.length ? Math.min(...open.map(m => m.matchday)) : 39;
}
async function getUserFromRequest(req) {
  const token = String(req.headers.authorization || "").replace(/^Bearer /, "");
  if (!token) return null;
  const { data } = await admin().auth.getUser(token);
  return data.user || null;
}
async function checkAccess(userId, currentGW) {
  async function checkAccess(userId, currentGW) {
  const s = await admin().from("app_season_config").select("is_season_ended").eq("season_id", "2026-27").maybeSingle();
  if (s.error) throw new Error("app_season_config: " + s.error.message);
  const isSeasonEnded = (s.data ? s.data.is_season_ended : false) || currentGW > 38;
  let profile = null;
  if (userId) {
    const p = await admin().from("profiles").select("*").eq("id", userId).maybeSingle();
    if (p.error) throw new Error("profiles: " + p.error.message);
    profile = p.data;
  }
  const hasAccess = !isSeasonEnded && !!profile && (profile.trial_gw === currentGW || profile.paid_gws_remaining > 0);
  return { isSeasonEnded, hasAccess, profile };
}

    profile = p.data;
  }
  const hasAccess = !isSeasonEnded && !!profile && (profile.trial_gw === currentGW || profile.paid_gws_remaining > 0);
  return { isSeasonEnded, hasAccess, profile };
}
module.exports = { admin, liveGW, getUserFromRequest, checkAccess, publicConfig: { url: URL_, anonKey: ANON } };
