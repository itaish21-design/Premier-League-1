"use strict";
const sa = require("../_lib/supabaseAdmin.js");
const { getCurrent } = require("../gameweek.js");
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const user = await sa.getUserFromRequest(req);
    if (!user) return res.status(401).json({ error: "Please sign in first." });
    const gw = sa.liveGW((await getCurrent()).matches || []);
    // One database transaction: season check, lowercase email, block list, profile and registry update.
    const { data, error } = await sa.admin().rpc("claim_trial", { uid: user.id, gw });
    if (error) throw error;
    if (data === "ok") return res.status(200).json({ trialGw: gw });
    const msg = { blocked: "This email is no longer eligible for a free gameweek.", season_ended: "The season has ended.", unconfirmed: "Please confirm your email first.", already_paid: "You already have paid access." };
    res.status(403).json({ error: msg[data] });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
};
