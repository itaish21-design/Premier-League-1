# PL Edge: self-hosted version with football-data.org

Gameweeks 12 and 13 are the saved record. Gameweek 14 onwards loads fixtures, results and team stats automatically
from football-data.org through a small server function (`api/gameweek.js`). Odds stay manual.

## Files
- `index.html`        the site
- `api/gameweek.js`   server function: calls football-data.org, respects its rate limit, caches
- `lib/engine.js`     turns matches into the tables the model needs
- `lib/config.js`     settings: season, European results, fatigue list
- `package.json`      tells Vercel to use Node 18 or newer

## Deploy (about 10 minutes)
1. Make a free account at github.com, then click New repository, name it `pl-edge`, keep it Private, click Create.
2. On the new repository page click "uploading an existing file". Unzip this package on your computer and drag in
   everything inside the `pl-edge` folder (`index.html`, `package.json`, `README.md` and the `api` and `lib` folders).
   Click Commit changes.
3. Make a free account at vercel.com (sign in with GitHub). Click Add New, then Project, and import the `pl-edge` repository.
4. Before clicking Deploy, open Environment Variables and add:
   Name: FOOTBALL_DATA_TOKEN   Value: your football-data.org token. Leave Framework Preset as "Other". Click Deploy.
5. When it finishes, open your site address. Choose Gameweek 14 in the selector. Test the function directly at
   `https://YOUR-SITE.vercel.app/api/gameweek?n=14` - you should see JSON, not an error.

## Updating
- European results: edit `lib/config.js` on GitHub (pencil icon) after each European matchday. Vercel redeploys by itself.
- Fatigue: in `lib/config.js`, `fatigue: { 14: ["Liverpool"] }` means Liverpool get the penalty in gameweek 14.

## How the rate limit is handled (free plan: 10 requests/minute)
- One request returns the whole season, and the answer is reused for 15 minutes (60 seconds while a match is on or about to start).
- Every response's rate-limit headers are read; with 2 or fewer requests left in the minute, no more calls are made until it resets.
- A 429 answer stops all calls until the reset time and the last good data is served meanwhile.
- Several people opening the site at once share one request. Vercel's cache also holds each answer.
- Earlier seasons (head-to-head only) are fetched at most once a week and never when requests are short.
