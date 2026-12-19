const {getDoc, setDoc, postToDiscord, countGames, playoffStartWeek} = require("./lib");

const LEAGUE_ID = process.env.SLEEPER_LEAGUE_ID;
// A 1-leg pick only exists in a playoff week with a single game on the slate.
const POINTS_TABLE = {1: 1, 2: 1, 3: 3, 4: 6, 5: 10, 6: 15};

async function recapWeek(season, week, nameByUser, playoffStart) {
  const posted = await getDoc(`summaryPosted/${season}_${week}`);
  if (posted) {
    console.log(`Week ${week} recap already posted — skipping.`);
    return;
  }

  const [rawMatchups, parlays] = await Promise.all([
    (await fetch(`https://api.sleeper.app/v1/league/${LEAGUE_ID}/matchups/${week}`)).json(),
    getDoc(`parlays/${season}_${week}`),
  ]);

  // A week with no games on its slate (e.g. the NFL's last week after the fantasy
  // season has ended) can't have parlays — don't post a recap for it.
  const games = countGames(rawMatchups);
  if (games === 0) {
    console.log(`Week ${week} had no games on its slate — skipping.`);
    return;
  }
  const label = week >= playoffStart ? " (Playoffs)" : "";

  const byMatchup = new Map();
  rawMatchups.forEach((e) => {
    if (e.matchup_id === null || e.matchup_id === undefined) return;
    if (!byMatchup.has(e.matchup_id)) byMatchup.set(e.matchup_id, []);
    byMatchup.get(e.matchup_id).push(e);
  });

  function winnerRosterId(matchupId) {
    const entries = byMatchup.get(matchupId);
    if (!entries || entries.length !== 2) return null;
    const [a, b] = entries;
    if (a.points === b.points) return null;
    return a.points > b.points ? a.roster_id : b.roster_id;
  }

  const picks = parlays || {};
  const results = Object.entries(picks).map(([userId, pick]) => {
    // Minimum legs shrinks with the slate (a lone championship game = a 1-leg pick).
    let hit = Array.isArray(pick.legs) && pick.legs.length >= Math.min(2, games);
    for (const leg of (pick.legs || [])) {
      if (winnerRosterId(leg.matchupId) !== leg.rosterId) {
        hit = false;
        break;
      }
    }
    const pts = hit ? (POINTS_TABLE[pick.legs.length] || 0) : 0;
    return {
      teamName: pick.teamName || nameByUser[userId] || "Unknown team",
      hit,
      pts,
      legCount: pick.legs ? pick.legs.length : 0,
    };
  }).sort((a, b) => b.pts - a.pts);

  if (results.length === 0) {
    await postToDiscord(`📋 **Week ${week}${label} recap** — nobody placed a parlay this week.`);
  } else {
    const lines = results.map((r) =>
      `${r.hit ? "✅" : "❌"} **${r.teamName}** — ${r.legCount}-leg — ${r.pts} pt${r.pts === 1 ? "" : "s"}`,
    );
    await postToDiscord([`📋 **Week ${week}${label} recap**`, ...lines].join("\n"));
  }

  await setDoc(`summaryPosted/${season}_${week}`, {postedAt: new Date().toISOString()});
  console.log(`Posted week ${week} recap.`);
}

async function main() {
  const nflState = await (await fetch("https://api.sleeper.app/v1/state/nfl")).json();
  // After the NFL regular season (Sleeper reports post/off), every week through 18 is complete.
  const seasonOver = nflState.season_type === "post" || nflState.season_type === "off";
  const lastCompletedWeek = Math.min(seasonOver ? 18 : (nflState.week || 1) - 1, 18);
  if (lastCompletedWeek < 1) {
    console.log("No completed week yet.");
    return;
  }

  const league = await (await fetch(`https://api.sleeper.app/v1/league/${LEAGUE_ID}`)).json();
  const season = league.season;
  const playoffStart = playoffStartWeek(league);

  const users = await (await fetch(`https://api.sleeper.app/v1/league/${LEAGUE_ID}/users`)).json();
  const nameByUser = {};
  users.forEach((u) => {
    nameByUser[u.user_id] = (u.metadata && u.metadata.team_name) ? u.metadata.team_name : u.display_name;
  });

  // Walk every completed week, not just the most recent one — if a
  // scheduled run gets skipped entirely (GitHub's cron has been known to
  // do this), the next successful run still catches up on what was missed
  // instead of silently leaving a week unrecapped forever.
  for (let week = 1; week <= lastCompletedWeek; week++) {
    await recapWeek(season, week, nameByUser, playoffStart);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
