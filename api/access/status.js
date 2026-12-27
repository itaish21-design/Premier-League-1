"use strict";
const sa = require("../_lib/supabaseAdmin.js");
const { getCurrent } = require("../gameweek.js");
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const user = await sa.getUserFromRequest(req);
    const currentGW = sa.liveGW((await getCurrent()).matches || []);
    const { isSeasonEnded, hasAccess, profile: p } = await sa.checkAccess(user && user.id, currentGW);
    let blocked = false;
    if (user) {
      const r = await sa.admin().from("free_trial_registry").select("is_blocked").eq("email", user.email.trim().toLowerCase()).maybeSingle();
      if (r.error) throw new Error("free_trial_registry: " + r.error.message);
      blocked = !!(r.data && r.data.is_blocked);
    }
    res.status(200).json({
      isSeasonEnded, currentGW, hasAccess,
      isEligibleForFreeGw: !isSeasonEnded && !hasAccess && !blocked && (!p || p.is_free_trial_eligible),
      subscriptionStatus: p ? p.subscription_status : "none", trialGw: p ? p.trial_gw : null,
      paidGwsRemaining: p ? p.paid_gws_remaining : 0,
      supabase: sa.publicConfig // public values the browser needs to sign in
    });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
};
