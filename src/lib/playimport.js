// Apple data export import for the Music play log.
//
// Apple's privacy export (privacy.apple.com, "Apple Media Services information") contains
// "Apple Music Play Activity.csv": one row per playback event with an exact timestamp. The
// snapshot log only knows plays from its first snapshot on; this module turns an export into
// a second, separate layer that covers the time BEFORE the first snapshot.
//
// File: ~/Library/Application Support/Kairos/music/imports/apple-export.json (private to the
// user). Only what the history needs is kept: time, seconds listened, song, artist, album.
// No locations, IP addresses, device or account identifiers. Importing again merges by
// Apple's event ID, so a newer export extends the history without duplicates.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./paths.js";
import { fold } from "./text.js";

export const IMPORT_VERSION = 1;
/** A playback counts as a play from this many milliseconds on (or when it ran to the end). */
export const MIN_PLAY_MS = 30000;
export const PLAY_FILE = "Apple Music Play Activity.csv";
export const DAILY_FILE = "Apple Music - Play History Daily Tracks.csv";

/* ================= CSV ================= */

/**
 * Rows of a CSV text (RFC 4180: quoted fields may hold commas, quotes and newlines).
 * @param {string} text
 * @returns {Generator<string[]>}
 */
export function* parseCsv(text) {
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let row = [];
  while (i < n) {
    let field;
    if (text.charCodeAt(i) === 34) {
      let j = i + 1, out = "";
      for (;;) {
        const q = text.indexOf('"', j);
        if (q === -1) { out += text.slice(j); i = n; break; }
        if (text.charCodeAt(q + 1) === 34) { out += text.slice(j, q + 1); j = q + 2; continue; }
        out += text.slice(j, q); i = q + 1; break;
      }
      field = out;
    } else {
      let j = i;
      while (j < n) { const c = text.charCodeAt(j); if (c === 44 || c === 10 || c === 13) break; j++; }
      field = text.slice(i, j); i = j;
    }
    row.push(field);
    if (text.charCodeAt(i) === 44) { i++; if (i === n) { row.push(""); yield row; } continue; }
    if (text.charCodeAt(i) === 13) i++;
    if (text.charCodeAt(i) === 10) i++;
    yield row;
    row = [];
  }
}

/**
 * Records of a CSV text with a header row, as getters by column name (missing columns read "").
 * @param {string} text
 * @returns {Generator<(name: string) => string>}
 */
export function* csvRecords(text) {
  const rows = parseCsv(text);
  const head = rows.next();
  if (head.done) return;
  const ix = new Map(head.value.map((k, i) => [k.trim(), i]));
  for (const r of rows) {
    if (r.length === 1 && r[0] === "") continue;
    yield (name) => { const i = ix.get(name); return i === undefined ? "" : (r[i] ?? ""); };
  }
}

/* ================= export → plays ================= */

/** "Artist - Song" from the daily file; the artist is everything before the first " - ". */
export function splitDescription(desc) {
  const s = String(desc || "");
  const k = s.indexOf(" - ");
  return k > 0 ? { artist: s.slice(0, k), song: s.slice(k + 3) } : null;
}

/**
 * Artist lookup from the daily file: by day and song, and by song alone (most frequent artist).
 * The play file has song and album but no artist column.
 * @param {string | null} dailyText
 */
export function artistIndex(dailyText) {
  const byDay = new Map(), bySong = new Map();
  if (dailyText) {
    for (const get of csvRecords(dailyText)) {
      const d = splitDescription(get("Track Description"));
      if (!d) continue;
      const song = fold(d.song);
      const day = get("Date Played");
      if (/^\d{8}$/.test(day)) byDay.set(`${day}|${song}`, d.artist);
      let m = bySong.get(song);
      if (!m) bySong.set(song, (m = new Map()));
      m.set(d.artist, (m.get(d.artist) || 0) + 1);
    }
  }
  const compact = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  /** @param {string} song @param {number} t */
  return (song, t) => {
    const f = fold(song);
    for (const off of [0, -1, 1]) {
      const a = byDay.get(`${compact(new Date(t + off * 86400e3))}|${f}`);
      if (a) return a;
    }
    const m = bySong.get(f);
    if (!m) return null;
    return [...m.entries()].sort((x, y) => y[1] - x[1])[0][0];
  };
}

/** Ways a playback stops without the listener leaving the song; a resume continues it. */
const INTERRUPTED = new Set(["PLAYBACK_MANUALLY_PAUSED", "PLAYBACK_SUSPENDED", "SCRUB_BEGIN", "OTHER", "NOT_APPLICABLE"]);

/**
 * Plays and skips from the export's play file.
 * Apple logs a pause and resume as two playback events; a resumed song (same song, starting
 * mid-song right after an interruption) is joined to the part before it, so one listen is one play.
 * A play: listened at least MIN_PLAY_MS in total, or ran to its natural end after at least half
 * the song. A skip: skipped forward before that. Everything else (short starts) is left out.
 * @param {string} playText  contents of "Apple Music Play Activity.csv"
 * @param {string | null} dailyText  contents of the daily file, for artists
 */
export function exportPlays(playText, dailyText) {
  const artistOf = artistIndex(dailyText);
  const events = [];
  for (const get of csvRecords(playText)) {
    if (get("Event Type") !== "PLAY_END") continue;
    if (get("Media Type") && get("Media Type") !== "AUDIO") continue;
    const name = get("Song Name").trim();
    if (!name) continue;
    const t = Date.parse(get("Event Start Timestamp") || get("Event Timestamp"));
    if (Number.isNaN(t)) continue;
    events.push({
      k: get("Event ID") || `${t}|${fold(name)}`, t, name,
      album: get("Album Name").trim() || null, container: get("Container Artist Name").trim() || null,
      ms: Number(get("Play Duration Milliseconds")) || 0, media: Number(get("Media Duration In Milliseconds")) || 0,
      startPos: Number(get("Start Position In Milliseconds")) || 0, end: get("End Reason Type"),
    });
  }
  events.sort((a, b) => a.t - b.t);
  // Join resumes: the previous event of the same song was interrupted and this one starts mid-song.
  const listens = [];
  const open = new Map(); // song key -> last listen of it
  for (const e of events) {
    const key = `${fold(e.name)}|${fold(e.album)}`;
    const prev = open.get(key);
    if (prev && INTERRUPTED.has(prev.end) && e.startPos > 1000 && e.t - prev.lastT < 12 * 3600e3) {
      prev.ms += e.ms; prev.end = e.end; prev.lastT = e.t;
      continue;
    }
    const l = { ...e, lastT: e.t };
    listens.push(l);
    open.set(key, l);
  }
  const plays = [], skips = [];
  for (const l of listens) {
    const rec = { k: l.k, t: l.t, ms: l.ms, n: l.name, a: artistOf(l.name, l.t) || l.container, al: l.album };
    if (l.ms >= MIN_PLAY_MS || (l.end === "NATURAL_END_OF_TRACK" && l.media > 0 && l.ms >= l.media / 2)) plays.push(rec);
    else if (l.end === "TRACK_SKIPPED_FORWARDS") skips.push(rec);
  }
  return { plays, skips };
}

/* ================= store ================= */

export const importPath = () => join(dataDir(), "music", "imports", "apple-export.json");

/** The saved import, or null. */
export function readImport() {
  try {
    const x = JSON.parse(readFileSync(importPath(), "utf8"));
    return x && Array.isArray(x.plays) ? x : null;
  } catch { return null; }
}

/**
 * Merges new plays and skips into the saved import (by event key) and writes it atomically.
 * @param {{ plays: any[], skips: any[] }} found
 * @param {Date} now
 */
export function saveImport(found, now = new Date()) {
  const prev = readImport();
  // An export is complete for its own span: there it replaces earlier imports (which may have
  // been read with older rules); outside it, earlier imports are kept. Same keys never repeat.
  const ts = [...found.plays, ...found.skips].map((p) => p.t);
  const lo = ts.length ? ts.reduce((m, t) => Math.min(m, t), Infinity) : Infinity;
  const hi = ts.length ? ts.reduce((m, t) => Math.max(m, t), -Infinity) : -Infinity;
  const keep = (a = []) => a.filter((p) => p.t < lo || p.t > hi);
  const merge = (a = [], b = []) => [...new Map([...keep(a), ...b].map((p) => [p.k, p])).values()].sort((x, y) => x.t - y.t);
  const plays = merge(prev?.plays, found.plays), skips = merge(prev?.skips, found.skips);
  const all = [...plays, ...skips];
  const doc = {
    v: IMPORT_VERSION,
    imported_at: now.toISOString(),
    imports: [...(prev?.imports || []), { at: now.toISOString(), plays: found.plays.length, skips: found.skips.length }],
    range: all.length ? { from: all.reduce((m, p) => Math.min(m, p.t), Infinity), to: all.reduce((m, p) => Math.max(m, p.t), -Infinity) } : null,
    plays, skips,
  };
  const dir = join(dataDir(), "music", "imports");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${importPath()}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(doc), { mode: 0o600 });
  renameSync(tmp, importPath());
  return { plays: plays.length, skips: skips.length, added: plays.length - (prev?.plays.length || 0), range: doc.range };
}

export function removeImport() {
  const had = existsSync(importPath());
  rmSync(importPath(), { force: true });
  return { removed: had };
}

/* ================= import → history ================= */

/**
 * Library matching: by song and artist, else by song and album; only unique matches count.
 * @param {{ tracks: Record<string, { name: string | null, artist: string | null, album: string | null }> }} catalog
 */
export function libraryMatcher(catalog) {
  const byArtist = new Map(), byAlbum = new Map();
  const add = (m, k, id) => { if (!k.includes("||")) m.set(k, m.has(k) && m.get(k) !== id ? null : id); };
  for (const [id, c] of Object.entries(catalog.tracks || {})) {
    for (const x of [c, ...((/** @type {any} */ (c)).aliases || [])]) {
      if (!x.name) continue;
      add(byArtist, `${fold(x.name)}|${fold(x.artist)}|`, id);
      if (x.album) add(byAlbum, `${fold(x.name)}|${fold(x.album)}|`, id);
    }
  }
  /** @param {{ n: string, a: string | null, al: string | null }} p @returns {string | null} */
  return (p) => byArtist.get(`${fold(p.n)}|${fold(p.a)}|`) ?? (p.al ? byAlbum.get(`${fold(p.n)}|${fold(p.al)}|`) : null) ?? null;
}

/**
 * The imported plays the history uses: only those before `cutoff` (the first snapshot), so no
 * play is counted twice. Library tracks use their catalog entry and ID; others get a stable
 * ID of their own ("x:artist|song") and in_library: false.
 * @param {any} imp  readImport()
 * @param {any} catalog
 * @param {number} cutoff
 */
export function importedHistory(imp, catalog, cutoff) {
  if (!imp || !imp.plays.length) return null;
  const match = libraryMatcher(catalog);
  const plays = [];
  for (const p of imp.plays) {
    if (p.t >= cutoff) continue;
    const lib = match(p);
    plays.push({
      at: p.t, in_library: !!lib,
      id: lib || `x:${fold(p.a)}|${fold(p.n)}`,
      c: lib ? catalog.tracks[lib] : { name: p.n, artist: p.a, album: p.al },
    });
  }
  const skips = imp.skips.filter((s) => s.t < cutoff).length;
  const from = imp.range ? imp.range.from : plays[0]?.at;
  const to = Math.min(imp.range ? imp.range.to : Infinity, cutoff);
  return { plays, skips, from, to };
}

/* ================= finding the files ================= */

/**
 * The play and daily files inside an export folder (searched recursively).
 * @param {string} dir
 * @returns {{ play: string | null, daily: string | null, zips: string[] }}
 */
export function findExportFiles(dir) {
  const out = { play: null, daily: null, zips: [] };
  const walk = (d, depth) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (depth < 6) walk(p, depth + 1); continue; }
      if (name === PLAY_FILE) out.play = p;
      else if (name === DAILY_FILE) out.daily = p;
      else if (/\.zip$/i.test(name)) out.zips.push(p);
    }
  };
  walk(dir, 0);
  return out;
}
