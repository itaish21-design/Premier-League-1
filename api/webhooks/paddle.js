"use strict";
// Phase 4 placeholder. It grants nothing until signatures are verified.
// 1. Verify the Paddle-Signature header against the raw body; de-duplicate by event id.
// 2. subscription.activated / transaction.completed (count each payment once, not both events):
//    rpc("paid_cycle", { uid }) adds 4 gameweeks, sets 'active' and blocks the email from free trials.
//    It does nothing once the season has ended.
// 3. Cancellation: set subscription_status = 'canceled'; access still follows trial_gw / paid_gws_remaining.
// 4. After GW38: pause or cancel every active subscription through Paddle's API.
module.exports = (req, res) => res.status(501).json({ error: "Phase 4" });
