// Apple data export import: CSV parsing, the play rule, artists, merging, and how imported
// plays join the snapshot history. Invented tracks, files in the test data directory.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { overlapCheck } from "../src/cli/music-import.js";
import { csvRecords, exportPlays, importedHistory, libraryMatcher, parseCsv, readImport, removeImport, saveImport, splitDescription } from "../src/lib/playimport.js";
import { dataDir } from "../src/lib/paths.js";
import { loadLog, readCatalog, readEntries, status, timeline, topPlays } from "../src/lib/playlog.js";

const at = (d, h = 12, m = 0) => new Date(2030, 0, d, h, m); // local times in January 2030
const day8 = (d) => `203001${String(d).padStart(2, "0")}`;
const music = () => join(dataDir(), "music");
beforeEach(() => rmSync(music(), { recursive: true, force: true }));

const q = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = (head, rows) => [head.map(q).join(","), ...rows.map((r) => head.map((k) => q(r[k] ?? "")).join(","))].join("\n") + "\n";

const PLAY_HEAD = ["Album Name", "Container Artist Name", "End Reason Type", "Event ID", "Event Start Timestamp", "Event Type", "IP City", "Media Duration In Milliseconds", "Media Type", "Play Duration Milliseconds", "Song Name", "Start Position In Milliseconds"];
const play = (id, song, album, t, ms, end = "NATURAL_END_OF_TRACK", extra = {}) => ({
  "Event ID": id, "Song Name": song, "Album Name": album, "Event Start Timestamp": t.toISOString(),
  "Event Type": "PLAY_END", "Media Type": "AUDIO", "Play Duration Milliseconds": ms,
  "Media Duration In Milliseconds": 200000, "End Reason Type": end, "IP City": "Secret City", ...extra,
});
const DAILY_HEAD = ["Date Played", "Track Description"];

test("csv: quoted commas, quotes, newlines, BOM, CRLF and a trailing empty field", () => {
  const rows = [...parseCsv('﻿a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n1,,\n')];
  assert.deepEqual(rows, [["a", "b", "c"], ["x, y", 'say "hi"', "line1\nline2"], ["1", "", ""]]);
  const recs = [...csvRecords("a,b\n1,2\n\n")].map((g) => [g("a"), g("b"), g("missing")]);
  assert.deepEqual(recs, [["1", "2", ""]]);
  assert.deepEqual(splitDescription("Ada Example & Bo - Song - Live"), { artist: "Ada Example & Bo", song: "Song - Live" });
  assert.equal(splitDescription("N/A"), null);
});

test("plays: 30 seconds or a natural end count, early skips are skips, the rest is left out", () => {
  const text = csv(PLAY_HEAD, [
    play("e1", "Alpha", "Album One", at(5, 8), 180000),                                  // full play
    play("e2", "Bravo", "Album One", at(5, 8, 5), 45000, "TRACK_SKIPPED_FORWARDS"),     // 45 s: a play
    play("e3", "Charlie", "Album Two", at(5, 8, 6), 4000, "TRACK_SKIPPED_FORWARDS"),    // skip
    play("e4", "Delta", "Album Two", at(5, 8, 7), 9000, "PLAYBACK_MANUALLY_PAUSED"),    // short pause: neither
    play("e5", "Echo", "Album Two", at(5, 8, 8), 120000, "NATURAL_END_OF_TRACK", { "Media Type": "VIDEO" }),
    play("e6", "", "Album Two", at(5, 8, 9), 120000),                                    // no song name
    play("e7", "Foxtrot", "Album Two", at(5, 8, 10), 120000, "NATURAL_END_OF_TRACK", { "Event Type": "PLAY_START" }),
    play("e8", "Golf", "Album Two", at(5, 8, 11), 15000, "NATURAL_END_OF_TRACK", { "Media Duration In Milliseconds": 20000 }), // short song to the end
  ]);
  const daily = csv(DAILY_HEAD, [
    { "Date Played": day8(5), "Track Description": "Ada Example - Alpha" },
    { "Date Played": day8(4), "Track Description": "Bo Sample - Bravo" },   // a day off: still found
    { "Date Played": day8(1), "Track Description": "Cy Test - Golf" },      // another day: by song
  ]);
  const { plays, skips } = exportPlays(text, daily);
  assert.deepEqual(plays.map((p) => [p.n, p.a]), [["Alpha", "Ada Example"], ["Bravo", "Bo Sample"], ["Golf", "Cy Test"]]);
  assert.deepEqual(skips.map((p) => p.n), ["Charlie"]);
  assert.ok(!JSON.stringify(plays).includes("Secret City"), "no location is kept");
  // Without the daily file the container artist is the fallback.
  const lone = exportPlays(csv(PLAY_HEAD, [play("e9", "Hotel", "X", at(5), 60000, "NATURAL_END_OF_TRACK", { "Container Artist Name": "Di Demo" })]), null);
  assert.equal(lone.plays[0].a, "Di Demo");
});

test("plays: a paused and resumed song is one play; a new start of the same song is another", () => {
  const text = csv(PLAY_HEAD, [
    play("p1", "Alpha", "Album One", at(5, 8), 60000, "PLAYBACK_MANUALLY_PAUSED"),
    play("p2", "Alpha", "Album One", at(5, 8, 10), 90000, "NATURAL_END_OF_TRACK", { "Start Position In Milliseconds": 60000 }),
    play("p3", "Alpha", "Album One", at(5, 9), 200000, "NATURAL_END_OF_TRACK"),                // played again from the start
    play("p4", "Bravo", "Album One", at(5, 10), 10000, "PLAYBACK_MANUALLY_PAUSED"),
    play("p5", "Bravo", "Album One", at(5, 10, 5), 25000, "NATURAL_END_OF_TRACK", { "Start Position In Milliseconds": 10000, "Media Duration In Milliseconds": 35000 }),
  ]);
  const { plays } = exportPlays(text, null);
  assert.deepEqual(plays.map((p) => [p.k, p.ms]), [["p1", 150000], ["p3", 200000], ["p4", 35000]]);
});

test("saving: importing the same export twice adds nothing; a newer export adds only new plays", () => {
  const p = (k, d) => ({ k, t: at(d).getTime(), ms: 60000, n: "Alpha", a: "Ada Example", al: "Album One" });
  assert.equal(saveImport({ plays: [p("a", 1), p("b", 2)], skips: [] }).added, 2);
  assert.equal(saveImport({ plays: [p("a", 1), p("b", 2)], skips: [] }).added, 0);
  const r = saveImport({ plays: [p("b", 2), p("c", 3)], skips: [{ ...p("s", 3), ms: 2000 }] });
  assert.deepEqual([r.plays, r.skips, r.added], [3, 1, 1]);
  assert.deepEqual(readImport().plays.map((x) => x.k), ["a", "b", "c"]);
  // A re-read of the same span replaces it: a play no longer found there disappears.
  saveImport({ plays: [p("a", 1), p("c", 3)], skips: [] });
  assert.deepEqual(readImport().plays.map((x) => x.k), ["a", "c"]);
  assert.deepEqual(removeImport(), { removed: true });
  assert.equal(readImport(), null);
});

test("library matching: by song and artist, else by song and album; ambiguous names do not match", () => {
  const match = libraryMatcher({ tracks: {
    L1: { name: "Alpha", artist: "Ada Example", album: "Album One" },
    L2: { name: "Bravo", artist: "Bo Sample", album: "Album Two" },
    L3: { name: "Same", artist: "Ada Example", album: "One" }, L4: { name: "Same", artist: "Ada Example", album: "Two" },
  } });
  assert.equal(match({ n: "alpha", a: "Ada Example", al: null }), "L1");
  assert.equal(match({ n: "Bravo", a: "Someone Else", al: "Album Two" }), "L2");
  assert.equal(match({ n: "Same", a: "Ada Example", al: null }), null);
  assert.equal(match({ n: "Unknown", a: "Nobody", al: "Nothing" }), null);
});

/* ---------- with the snapshot log ---------- */

const writeLog = (entries, tracks) => {
  mkdirSync(music(), { recursive: true });
  writeFileSync(join(music(), "snapshots-2030.jsonl"), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  writeFileSync(join(music(), "catalog.json"), JSON.stringify({ v: 1, tracks }));
};
const TRACKS = { L1: { name: "Alpha", artist: "Ada Example", album: "Album One" } };
const imported = (k, d, n = "Alpha", a = "Ada Example", h = 9) => ({ k, t: at(d, h).getTime(), ms: 60000, n, a, al: "Album One" });

test("history: imported plays fill the time before the first snapshot and never double count", () => {
  // Snapshots from January 10: Alpha goes 5 -> 7 on the 10th.
  writeLog([
    { t: at(10, 8).toISOString(), counts: { L1: 5 }, last: {} },
    { t: at(10, 20).toISOString(), counts: { L1: 7 }, last: { L1: at(10, 18).toISOString() } },
  ], TRACKS);
  saveImport({ plays: [
    imported("a", 3), imported("b", 3), imported("c", 4, "Streamed Song", "Bo Sample"),
    imported("d", 10), // after the first snapshot: the log is the source, not counted again
  ], skips: [] });
  const log = loadLog();
  assert.equal(log.exported.plays.length, 3);
  const top = topPlays(log, { since: at(1).getTime(), until: at(31).getTime(), group_by: "track" });
  const alpha = top.items.find((r) => r.name === "Alpha");
  assert.equal(alpha.plays, 4, "2 imported + 2 from the log, one track");
  assert.equal(alpha.exported_plays, 2);
  assert.equal(alpha.not_in_library_plays, 0);
  const streamed = top.items.find((r) => r.name === "Streamed Song");
  assert.deepEqual([streamed.plays, streamed.not_in_library_plays], [1, 1]);
  // Snapshot-only groups look as before (no export fields).
  const lateOnly = topPlays(log, { since: at(10).getTime(), until: at(11).getTime() });
  assert.equal("exported_plays" in lateOnly.items[0], false);
  // Days inside the export are counted (0 on a quiet day), days before it stay unknown.
  const days = Object.fromEntries(timeline(log, { since: at(1, 0).getTime(), until: at(12, 0).getTime(), bucket: "day" }).map((r) => [r.period.slice(8), r.plays]));
  assert.deepEqual([days["02"], days["03"], days["04"], days["05"], days["10"]], [null, 2, 1, 0, 2]);
  const s = status();
  assert.deepEqual([s.export.plays, s.export.not_in_library_plays], [3, 1]);
});

test("history: with an import but no snapshots yet, the whole import is used", () => {
  saveImport({ plays: [imported("a", 3), imported("b", 20)], skips: [] });
  const h = importedHistory(readImport(), { tracks: TRACKS }, Infinity);
  assert.equal(h.plays.length, 2);
  assert.equal(loadLog().exported.plays.length, 2);
});

test("overlap check: library plays per day from both sources where they overlap", () => {
  writeLog([
    { t: at(10, 8).toISOString(), counts: { L1: 5 }, last: {} },
    { t: at(11, 20).toISOString(), counts: { L1: 7 }, last: { L1: at(11, 18).toISOString() } },
  ], TRACKS);
  saveImport({ plays: [imported("a", 9), imported("b", 11, "Alpha", "Ada Example", 17), imported("c", 11, "Alpha", "Ada Example", 19), imported("x", 11, "Streamed Song", "Bo Sample", 12)], skips: [] });
  const r = overlapCheck(readImport(), readCatalog(), readEntries().entries);
  assert.deepEqual([r.export_plays, r.log_plays], [2, 2]);
  assert.deepEqual(r.days.map((d) => [d.day.slice(8), d.export, d.log]), [["11", 2, 2]]);
});
