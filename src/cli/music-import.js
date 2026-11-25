#!/usr/bin/env node
// Imports an Apple data export (privacy.apple.com, "Apple Media Services information") into
// the Music play log, as exact plays from before the first snapshot.
//
//   music-import.js <export folder or .zip>   import (again: merges, no duplicates)
//   music-import.js status                    what was imported
//   music-import.js remove                    delete the import; the snapshot log stays
//
// Reads only the play file and the daily file of the export. Keeps time, seconds listened,
// song, artist and album; no locations, IP addresses, device or account identifiers.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { localDay } from "../lib/dates.js";
import { exportPlays, findExportFiles, importPath, importedHistory, readImport, removeImport, saveImport } from "../lib/playimport.js";
import { placeEvent, readCatalog, readEntries, replay, status } from "../lib/playlog.js";

/** The export files in a folder, unpacking zips into a temp folder when needed. */
function locate(input) {
  const temps = [];
  const unzip = (zip) => {
    const dir = mkdtempSync(join(tmpdir(), "kairos-export-"));
    temps.push(dir);
    execFileSync("/usr/bin/ditto", ["-x", "-k", zip, dir], { stdio: "ignore" });
    return dir;
  };
  let dir = statSync(input).isDirectory() ? input : unzip(input);
  let f = findExportFiles(dir);
  for (const z of f.zips) { if (f.play) break; f = { ...findExportFiles(unzip(z)), zips: [] }; }
  return { ...f, cleanup: () => temps.forEach((d) => rmSync(d, { recursive: true, force: true })) };
}

/**
 * Library plays per day where the export and the snapshot log overlap, from both sources.
 * Close numbers mean the import lines up with the log.
 */
export function overlapCheck(imp, catalog, entries) {
  const { events, times } = replay(entries);
  if (!times.length || !imp?.range) return null;
  // Up to and including the export's last play, so neither side counts plays the other cannot have.
  const from = times[0], to = Math.min(imp.range.to + 1, times.at(-1));
  if (to <= from) return null;
  // Every imported play in the overlap (the history itself stops at the first snapshot).
  const lib = importedHistory(imp, catalog, Infinity).plays.filter((p) => p.in_library && p.at >= from && p.at < to);
  const days = new Map();
  const row = (d) => { if (!days.has(d)) days.set(d, { day: d, export: 0, log: 0 }); return days.get(d); };
  for (const p of lib) row(localDay(new Date(p.at))).export++;
  for (const e of events) { const p = placeEvent(e); if (p.at >= from && p.at < to) row(localDay(new Date(p.at))).log += p.n; }
  const rows = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), export_plays: sum("export"), log_plays: sum("log"), days: rows };
}

function runImport(input) {
  const f = locate(input);
  try {
    if (!f.play) throw new Error(`No "Apple Music Play Activity.csv" found in ${input}.`);
    const found = exportPlays(readFileSync(f.play, "utf8"), f.daily ? readFileSync(f.daily, "utf8") : null);
    const saved = saveImport(found);
    const imp = readImport();
    const { entries } = readEntries();
    const catalog = readCatalog();
    const hist = importedHistory(imp, catalog, Infinity);
    const inLib = hist ? hist.plays.filter((p) => p.in_library).length : 0;
    return {
      file: importPath(),
      found: { plays: found.plays.length, skips: found.skips.length, daily_file: !!f.daily },
      saved: { plays: saved.plays, skips: saved.skips, change_from_before: saved.added },
      range: saved.range ? { from: new Date(saved.range.from).toISOString(), to: new Date(saved.range.to).toISOString() } : null,
      matched_to_library: hist ? `${inLib} of ${hist.plays.length} plays (${Math.round((100 * inLib) / Math.max(1, hist.plays.length))}%)` : null,
      overlap_check: overlapCheck(imp, catalog, entries),
    };
  } finally {
    f.cleanup();
  }
}

function main(argv) {
  const [cmd] = argv;
  if (!cmd) { console.error("usage: music-import.js <export folder or .zip> | status | remove"); process.exitCode = 2; return; }
  if (cmd === "status") { const s = status(); console.log(JSON.stringify({ file: importPath(), export: s.export, first_snapshot: s.first }, null, 1)); return; }
  if (cmd === "remove") { console.log(JSON.stringify(removeImport())); return; }
  try {
    console.log(JSON.stringify(runImport(cmd), null, 1));
  } catch (e) {
    console.error(String(/** @type {any} */ (e).message || e));
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === (await import("node:fs")).realpathSync(process.argv[1])) main(process.argv.slice(2));
