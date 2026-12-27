"use strict";
const fs = require("fs"), path = require("path");
const sa = require("../_lib/supabaseAdmin.js");
const gameweek = require("../gameweek.js");
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const user = await sa.getUserFromRequest(req);
    if (!user) return res.status(401).json({ error: "locked", reason: "logged_out" });
    const gw = sa.liveGW((await gameweek.getCurrent()).matches || []);
    const a = await sa.checkAccess(user.id, gw);
    if (!a.hasAccess) return res.status(403).json({ error: "locked", reason: a.isSeasonEnded ? "season_ended" : "locked" });
    let code = 200, data;
    await gameweek({ query: { n: gw }, headers: {}, internal: true },
      { setHeader() {}, status(c) { code = c; return this; }, json(b) { data = b; return this; } });
    if (code !== 200) return res.status(code).json(data);
    const html = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
    const { model, picks } = new Function(html.split("/*MODEL-START*/")[1].split("/*MODEL-END*/")[0] + ";return{model,picks}")();
    data.picks = {};
    for (const f of data.F) data.picks[f[0]] = picks(model(f, data)).map(x => x.t);
    res.status(200).json(data);
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
};
