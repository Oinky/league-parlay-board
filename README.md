# Discord notifications via GitHub Actions

No Firebase Cloud Functions, no Blaze plan, no separate host — this runs
entirely on GitHub's free scheduled workflows.

## What's here
- `scripts/lib.js` — talks to Firestore over its plain REST API (no SDK,
  no credentials needed, since your Firestore rules already allow open
  read/write) and posts messages (and now files) to your Discord webhook.
- `scripts/notify-submissions.js` — runs every 5 minutes, checks every
  week's parlays for anything submitted since the last run, and posts it.
- `scripts/weekly-recap.js` — runs every Tuesday morning, scores the
  just-finished week against real Sleeper results, and posts a leaderboard.
- `scripts/check-kickoff.js` — runs every 5 minutes, checks the real NFL
  schedule (via ESPN's scoreboard) for the week's first kickoff, and signals
  whether it's within ~10 minutes of go-time.
- `scripts/post-board-snapshot.js` — only runs when check-kickoff says
  it's time. Loads your live site in a headless browser, screenshots "This
  week's board," and posts the image to Discord.
- `scripts/lock-reminder.js` — runs every 5 minutes, and once kickoff is
  within 3 hours away (edit `REMINDER_HOURS_BEFORE` in the file to change
  this), posts a reminder listing anyone who hasn't submitted a parlay yet.
- `.github/workflows/tick.yml` — ONE workflow, every 5 minutes, that runs
  `notify-submissions`, `lock-reminder` and `check-kickoff` (plus the
  screenshot step when it's time) in sequence. It replaces the three
  separate every-5-minute workflows from earlier versions; a `concurrency`
  guard keeps overlapping runs from double-posting to Discord.
- `.github/workflows/weekly-recap.yml` — the weekly Tuesday recap.

## Setup

1. **Update Firestore security rules** (Firebase console → Firestore
   Database → Rules) to allow the bookkeeping collections these scripts
   use, alongside your existing `parlays` rule:

   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /parlays/{docId}              { allow read, write: if true; }
       match /botState/{docId}             { allow read, write: if true; }
       match /summaryPosted/{docId}         { allow read, write: if true; }
       match /boardSnapshotPosted/{docId}   { allow read, write: if true; }
       match /lockReminderPosted/{docId}    { allow read, write: if true; }
     }
   }
   ```

2. **Add this folder to your GitHub repo** — the same repo your GitHub
   Pages site lives in is fine, or a separate one. Either way, commit the
   `scripts/`, `.github/workflows/`, and `package.json` files.

   **If you installed an earlier version, delete these three old workflow
   files** from `.github/workflows/` (tick.yml replaces all of them, and
   leaving them in place would run everything twice):
   `notify-submissions.yml`, `lock-reminder.yml`, `board-snapshot.yml`.

3. **Add your Discord webhook as a repo secret** — repo → Settings →
   Secrets and variables → Actions → New repository secret. Name it
   `DISCORD_WEBHOOK_URL`, paste the webhook URL from Discord (Channel
   Settings → Integrations → Webhooks → New Webhook).

4. **Set your site URL for the snapshot step** — open
   `.github/workflows/tick.yml` and replace
   `https://YOUR_USERNAME.github.io/YOUR_REPO/` with your real GitHub
   Pages URL. This one's hardcoded in the workflow file rather than a
   secret since it's just your public site's address, not sensitive.

5. **Enable Actions** if prompted — on a fresh repo, GitHub sometimes
   shows an "Enable workflows" button the first time you open the Actions
   tab.

6. **Test it** — Actions tab → "Parlay bot tick" → "Run workflow".
   For the screenshot pipeline, tick the **force_snapshot** box: it will
   screenshot your live site and post it to Discord right away, ignoring
   kickoff timing, and without marking the week as done (so the real
   pre-kickoff post still happens). Without that box, a manual run behaves
   exactly like a scheduled one and only posts when kickoff is actually
   close.

## Playoff weeks

Parlays continue through the fantasy playoffs. The bot follows the same rules
as the site:

- **Only real games count.** A "game" is a Sleeper matchup pairing two teams.
  Byes and teams without a game aren't on the slate, and Sleeper doesn't publish
  a playoff round until the round before it finishes. If a week has no games
  yet, the lock reminder and board screenshot stay silent instead of posting
  something misleading, and they start working as soon as matchups appear.
- **Labels.** Messages for weeks at or after your league's `playoff_week_start`
  say "(Playoffs)"; the lock reminder also says how many games are on the slate.
- **Recaps.** The weekly recap covers playoff weeks too, scores a lone
  championship game as a 1-leg pick (1 point), and skips any week with no games.
- **After the season.** Once Sleeper reports the post/off-season (or the week is
  past 18) nothing posts any more, so there's no off-season noise.

## Good to know

- **Scheduling isn't instant, and GitHub's cron has been unreliable.**
  These are "best effort" schedules — GitHub's own docs say so, and in
  practice scheduled runs can land minutes-to-hours late, especially on
  lower-activity repos. A commit to the repo sometimes helps resync a
  stalled schedule. If reliability matters a lot to your league, an
  event-driven approach (Firebase Cloud Functions) sidesteps this, at the
  cost of needing Firebase's Blaze plan.
- **The board snapshot depends on two undocumented APIs** — Sleeper's own
  schedule endpoint (used elsewhere in the site already) and ESPN's public
  scoreboard endpoint (used here just to get precise kickoff times, since
  Sleeper's schedule doesn't include time-of-day). Both are widely used
  and fairly stable, but neither is officially supported, so treat this
  feature as "best effort" rather than guaranteed.
- **The screenshot step is heavier than the others.** It only actually
  runs once a week (when kickoff is imminent), but that one run installs
  a headless browser and loads your live site, so it takes noticeably
  longer than the other workflows' runs. The `actions/cache` step keeps
  repeat installs fast after the first week.
- **Inactive repos pause schedules.** GitHub automatically disables
  scheduled workflows after 60 days with no repo activity. A commit (like
  updating the site) resets that clock; otherwise you'd need to
  re-enable it manually from the Actions tab once a season.
- **No FIREBASE_PROJECT_ID / SLEEPER_LEAGUE_ID secrets needed** — those
  aren't sensitive, so they're set directly in the workflow files. Only
  the Discord webhook URL is a secret.
