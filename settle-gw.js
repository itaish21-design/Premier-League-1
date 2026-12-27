"use strict";
const sa = require("../_lib/supabaseAdmin.js");
const { getCurrent } = require("../gameweek.js");
module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const secret = process.env.CRON_SECRET;
    let allowed = !!secret && req.headers["x-cron-secret"] === secret;
    if (!allowed) {
      const user = await sa.getUserFromRequest(req);
      if (user) allowed = !!((await sa.admin().from("profiles").select("is_admin").eq("id", user.id).maybeSingle()).data || {}).is_admin;
    }
    if (!allowed) return res.status(403).json({ error: "forbidden" });
    const { settledGW, singlesProfit } = req.body || {};
    if (!Number.isInteger(settledGW) || settledGW < 1 || settledGW > 38 || !Number.isFinite(singlesProfit))
      return res.status(400).json({ error: "send numbers: settledGW (1-38) and singlesProfit" });
    const games = ((await getCurrent()).matches || []).filter(m => m.matchday === settledGW && !["POSTPONED", "CANCELLED"].includes(m.status));
    if (!games.length || games.some(m => m.status !== "FINISHED")) return res.status(409).json({ error: "Gameweek has not finished." });
    const { data, error } = await sa.admin().rpc("settle_gw", { g: settledGW, profit: singlesProfit });
    if (error) throw error;
    res.status(200).json({ result: data });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
};
