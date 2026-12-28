// Settings you may need to edit.
module.exports = {
  season: 2026,            // football-data.org season = year the season starts
  historySeasons: [2022, 2023, 2024, 2025], // used only for head-to-head
  oddsFromGameweek: 17,    // earlier gameweeks keep their saved odds and never call The Odds API
  bookmakers: ["pinnacle", "unibet_se", "unibet_nl", "williamhill", "betfair_ex_eu"], // first one with the price wins
  // European league-phase results, oldest first: [goals for, goals against]. Update after each European matchday.
  euro: {
    "Liverpool":[[2,1],[6,3],[4,3],[2,3],[3,0],[1,2]],
    "Arsenal":[[1,0],[3,0],[2,2],[2,1],[1,1],[2,4]],
    "Man City":[[2,0],[2,4],[5,1],[3,2],[2,2],[1,2]],
    "Aston Villa":[[3,2],[6,0],[3,1],[0,3],[0,1],[1,1]],
    "Man United":[[4,0],[0,2],[1,4],[3,2],[2,2],[1,1]],
    "Bournemouth":[[2,1],[3,0],[3,0],[3,1],[2,1],[2,3]],
    "Crystal Palace":[[4,0],[2,3],[2,2],[1,1],[2,1],[2,2]],
    "Sunderland":[[1,0],[2,1],[1,1],[0,2],[1,1],[0,3]],
    "Brighton":[[4,0],[0,0],[1,0],[4,0],[2,2],[1,1]]
  },
  // Teams whose last European match before a gameweek was AWAY (-2% attack, +2% conceded). Key = gameweek number.
    // Teams whose last European match before a gameweek was AWAY (-2% attack, +2% conceded). Key = gameweek number.
  fatigue: { 17: ["Brighton"] }

};
