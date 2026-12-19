// Minimal Firestore REST client + Discord poster, no dependencies needed.
// Reads/writes rely on your Firestore rules allowing open access to these
// collections (see the rules snippet in the setup instructions).

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function fromValue(v) {
  if (!v) return null;
  if ("nullValue" in v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return parseInt(v.integerValue, 10);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("mapValue" in v) return fromFields(v.mapValue.fields || {});
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  return null;
}

function fromFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = fromValue(v);
  return out;
}

function toValue(v) {
  if (v === null || v === undefined) return {nullValue: null};
  if (typeof v === "string") return {stringValue: v};
  if (typeof v === "number") {
    return Number.isInteger(v) ? {integerValue: String(v)} : {doubleValue: v};
  }
  if (typeof v === "boolean") return {booleanValue: v};
  if (Array.isArray(v)) return {arrayValue: {values: v.map(toValue)}};
  if (typeof v === "object") return {mapValue: {fields: toFields(v)}};
  return {stringValue: String(v)};
}

function toFields(obj) {
  const out = {};
  for (const [k, val] of Object.entries(obj)) out[k] = toValue(val);
  return out;
}

async function getDoc(path) {
  const res = await fetch(`${BASE}/${path}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore GET ${path} failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  return fromFields(json.fields || {});
}

async function setDoc(path, obj) {
  const res = await fetch(`${BASE}/${path}`, {
    method: "PATCH",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({fields: toFields(obj)}),
  });
  if (!res.ok) throw new Error(`Firestore PATCH ${path} failed: ${res.status} ${await res.text()}`);
}

async function postToDiscord(content) {
  if (!WEBHOOK_URL) {
    console.error("DISCORD_WEBHOOK_URL is not set");
    return;
  }
  const res = await fetch(WEBHOOK_URL, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({content}),
  });
  if (!res.ok) console.error("Discord post failed", res.status, await res.text());
}

async function postFileToDiscord(buffer, filename, content) {
  if (!WEBHOOK_URL) {
    console.error("DISCORD_WEBHOOK_URL is not set");
    return;
  }
  const form = new FormData();
  form.append("payload_json", JSON.stringify({content: content || ""}));
  form.append("file", new Blob([buffer], {type: "image/png"}), filename);
  const res = await fetch(WEBHOOK_URL, {method: "POST", body: form});
  if (!res.ok) console.error("Discord file post failed", res.status, await res.text());
}

/* A "game" on a week's slate = a Sleeper matchup_id shared by exactly two
   rosters. Playoff weeks only pair the teams still alive (byes and unpaired
   teams have no matchup_id), and rounds aren't published until the round
   before finishes — so "how many games are there?" decides whether anyone
   can make a pick at all. */
function countGames(rawMatchups) {
  const sizes = new Map();
  (rawMatchups || []).forEach((e) => {
    if (e.matchup_id === null || e.matchup_id === undefined) return;
    sizes.set(e.matchup_id, (sizes.get(e.matchup_id) || 0) + 1);
  });
  let games = 0;
  sizes.forEach((n) => { if (n === 2) games++; });
  return games;
}

async function fetchGameCount(leagueId, week) {
  const res = await fetch(`https://api.sleeper.app/v1/league/${leagueId}/matchups/${week}`);
  if (!res.ok) return 0;
  return countGames(await res.json());
}

/* False once the NFL regular season is over (Sleeper then reports the post/off
   season, where week numbers can restart) — nothing should post after that. */
function seasonIsActive(nflState) {
  const t = nflState.season_type;
  return t !== "post" && t !== "off" && (nflState.week || 1) <= 18;
}

function playoffStartWeek(league) {
  return (league && league.settings && league.settings.playoff_week_start) || 15;
}

module.exports = {getDoc, setDoc, postToDiscord, postFileToDiscord, countGames, fetchGameCount, seasonIsActive, playoffStartWeek};
