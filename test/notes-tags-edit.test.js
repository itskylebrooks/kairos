// notes_tag, notes_append at the start, notes_edit, and tagged notes in replace. Invented data only.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { inlineObjects, parseTags } from "../src/apps/notes.js";
import { activityDir } from "../src/lib/activity.js";
import { readConfig } from "../src/lib/config.js";
import { setFakeFixtures } from "../src/lib/fake.js";
import { createServer } from "../src/server.js";

beforeEach(() => rmSync(activityDir(), { recursive: true, force: true }));
afterEach(() => setFakeFixtures(null));

const ACC = "x-coredata://TEST/ICAccount/p1";
const F = (n) => `x-coredata://TEST/ICFolder/p${n}`;
const N = (n) => `x-coredata://TEST/ICNote/p${n}`;
const T = (h) => new Date(Date.UTC(2030, 0, 2, h)).toISOString();
const FOLDERS = {
  accounts: [{ id: ACC, name: "iCloud", default_folder: F(2) }], default_account: ACC,
  folders: [
    { id: F(1), name: "Recently Deleted", shared: false, container: ACC, account: ACC, count: 0 },
    { id: F(2), name: "Notes", shared: false, container: ACC, account: ACC, count: 1 },
  ],
};
const TITLE = "Packing list";
const HTML = "<div><h1>Packing list</h1></div>\n<div>Take 2 towels and a hat.</div>\n<div>Take 2 towels to the beach.</div>\n";
const note = (extra = {}) => ({ found: true, id: N(10), name: TITLE, folder: F(2), created: T(1), modified: T(5), locked: false, shared: false, attachments: [], body: HTML, text: `${TITLE}\nTake 2 towels and a hat.\nTake 2 towels to the beach.`, ...extra });
const TAGGED = { text: `${TITLE}\nTake 2 towels and a hat.\n\n￼ ￼` };

function server(env = {}) {
  const s = createServer({ config: readConfig({ KAIROS_APPS: "notes", KAIROS_WRITE: "notes", ...env }) });
  return async (name, args) => {
    const res = await s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return res.result.isError ? { error: res.result.content[0].text } : res.result.structuredContent;
  };
}
const fixtures = (over = {}) => ({
  osascript: {
    "notes.folders": [{ output: FOLDERS }],
    "notes.get": [{ match: { id: N(10) }, output: note() }],
    "notes.by_name": [{ match: { name: TITLE }, output: [{ id: N(10), folder: F(2), created: T(1) }] }],
    ...over.osascript,
  },
  // The read shortcut returns the note's text without its title line.
  shortcuts: { "Kairos: Read Note": [{ match: { name: TITLE }, output: "matches: 1\nTake 2 towels and a hat.\nTake 2 towels to the beach." }], ...over.shortcuts },
});
const runs = (fx, name) => (fx.calls?.shortcuts ?? []).filter((c) => c.name === name).map((c) => c.input);

test("tags are read from the read shortcut's Body and counted against the inline items", () => {
  assert.deepEqual(parseTags("Price x#y\n\n#draft #Book_notes #draft"), ["draft", "Book_notes"]);
  // Typed "#word" text looks like a tag here; Kairos trusts the list only when it matches the inline item count.
  assert.deepEqual(parseTags("see #typed"), ["typed"]);
  assert.equal(inlineObjects({ text: "a ￼ b ￼", attachments: [{ name: null }] }), 1, "a table is an attachment, the rest are inline items");
  assert.equal(inlineObjects({ text: "plain", attachments: [] }), 0);
});

test("notes_tag adds real tags in one step, skips what is there, and undo removes them", async () => {
  const fx = fixtures({
    osascript: { "notes.get": [{ match: { id: N(10) }, once: true, output: note({ text: `${TITLE}\n\n￼` }) }, { match: { id: N(10) }, output: note({ ...TAGGED, modified: T(6) }) }] },
    shortcuts: {
      "Kairos: Read Note": [{ match: { name: TITLE }, once: true, output: `matches: 1\n\n#trip` }, { match: { name: TITLE }, output: `matches: 1\nTake 2 towels and a hat.\n\n#trip #draft` }],
      "Kairos: Tag Note": [{ output: "matches: 1" }],
    },
  });
  setFakeFixtures(fx);
  const call = server();
  const r = await call("notes_tag", { id: N(10), add: ["#draft", "Trip"] });
  assert.equal(r.changed, true, r.error);
  assert.deepEqual(r.added, ["draft"]);
  assert.deepEqual(r.already_tagged, ["Trip"]);
  assert.deepEqual(r.tags, ["trip", "draft"]);
  assert.equal(r.confirmation, undefined, "one step");
  assert.deepEqual(runs(fx, "Kairos: Tag Note"), [{ name: TITLE, tag: "draft", mode: "add" }]);

  const u = await call("kairos_undo", { id: r.activity_id });
  assert.match(u.preview, /remove #draft/, u.error);
  await call("kairos_undo", { id: r.activity_id, confirmation: u.confirmation });
  assert.deepEqual(runs(fx, "Kairos: Tag Note").at(-1), { name: TITLE, tag: "draft", mode: "remove" });
});

test("notes_tag refuses bad names, and does nothing for tags that are not there", async () => {
  const fx = fixtures({ shortcuts: { "Kairos: Tag Note": [{ output: "matches: 1" }] } });
  setFakeFixtures(fx);
  const call = server();
  assert.match((await call("notes_tag", { id: N(10), add: ["two words"] })).error, /letters, digits/);
  assert.match((await call("notes_tag", { id: N(10), add: ["#"] })).error, /empty tag/);
  assert.match((await call("notes_tag", { id: N(10) })).error, /Pass add or remove/);
  assert.match((await call("notes_tag", { id: N(10), add: ["a"], remove: ["A"] })).error, /both add and remove/);
  assert.match((await call("notes_tag", { id: N(10), add: Array.from({ length: 11 }, (_, i) => `t${i}`) })).error, /At most 10/);
  const r = await call("notes_tag", { id: N(10), remove: ["draft"] });
  assert.equal(r.changed, false, r.error);
  assert.deepEqual(r.not_on_note, ["draft"]);
  assert.equal(r.activity_id, undefined);
  assert.equal(runs(fx, "Kairos: Tag Note").length, 0, "removing a tag that is not there never runs the shortcut (it would create the tag)");
});

test("notes_tag: a second match found by Shortcuts stops it with nothing changed", async () => {
  const fx = fixtures({ shortcuts: { "Kairos: Tag Note": [{ output: "matches: 2" }] } });
  setFakeFixtures(fx);
  assert.match((await server()("notes_tag", { id: N(10), add: ["draft"] })).error, /Shortcuts found 2 notes/);
});

test("notes_append position start goes through the prepend shortcut", async () => {
  const fx = fixtures({
    osascript: { "notes.get": [{ match: { id: N(10) }, once: true, output: note() }, { match: { id: N(10) }, output: note({ modified: T(6), text: `${TITLE}\nToday: sunscreen\nTake 2 towels and a hat.\nTake 2 towels to the beach.` }) }] },
    shortcuts: { "Kairos: Prepend to Note": [{ output: "matches: 1" }] },
  });
  setFakeFixtures(fx);
  const call = server();
  const r = await call("notes_append", { id: N(10), markdown: "**Today:** sunscreen", position: "start" });
  assert.equal(r.appended, true, r.error);
  assert.equal(r.position, "start");
  assert.deepEqual(runs(fx, "Kairos: Prepend to Note"), [{ name: TITLE, markdown: "**Today:** sunscreen" }]);
  assert.equal(runs(fx, "Kairos: Append to Note").length, 0);
  assert.match((await call("kairos_activity", { since: "2020-01-01" })).changes[0].summary, /at the start of the note "Packing list"/);
  assert.match((await call("notes_append", { id: N(10), markdown: "x", position: "middle" })).error, /must be one of: end, start/);
});

test("notes_edit replaces exactly one passage through the replace path, with a preview", async () => {
  const fx = fixtures({
    osascript: {
      // The plain text already shows the new line, so the rebuild's check passes at once.
      "notes.get": [{ match: { id: N(10) }, output: note({ text: `${TITLE}\nTake 3 towels and a hat.\nTake 2 towels to the beach.` }) }],
      "notes.clear": [{ output: { name: TITLE } }],
    },
    shortcuts: { "Kairos: Append to Note": [{ output: "matches: 1" }], "Kairos: Read Note": [{ output: "matches: 1\nTake 3 towels and a hat.\nTake 2 towels to the beach." }] },
  });
  setFakeFixtures(fx);
  const call = server();
  const p = await call("notes_edit", { id: N(10), old_text: "2 towels and", new_text: "3 towels and", expected_modified: T(5) });
  assert.match(p.preview, /replace one passage: "2 towels and" with "3 towels and"/, p.error);
  assert.equal(runs(fx, "Kairos: Append to Note").length, 0, "a preview writes nothing");
  const r = await call("notes_edit", { id: N(10), old_text: "2 towels and", new_text: "3 towels and", expected_modified: T(5), confirmation: p.confirmation });
  assert.equal(r.edited, true, r.error);
  assert.deepEqual(runs(fx, "Kairos: Append to Note").map((c) => c.markdown), ["# Packing list\n\nTake 3 towels and a hat.\nTake 2 towels to the beach."]);
  const log = await call("kairos_activity", { since: "2020-01-01" });
  assert.match(log.changes[0].summary, /Edited the note "Packing list": replaced one passage of 12 characters with 12/);
  assert.equal(log.changes[0].can_undo, true);
});

test("notes_edit refuses a passage that is missing or not unique, and tagged notes", async () => {
  setFakeFixtures(fixtures());
  const call = server({ KAIROS_CONFIRM: "off" });
  assert.match((await call("notes_edit", { id: N(10), old_text: "4 towels", new_text: "x", expected_modified: T(5) })).error, /was not found/);
  assert.match((await call("notes_edit", { id: N(10), old_text: "2 towels", new_text: "3 towels", expected_modified: T(5) })).error, /occurs 2 times/);
  assert.match((await call("notes_edit", { id: N(10), old_text: "hat", new_text: "hat", expected_modified: T(5) })).error, /the same/);
  assert.match((await call("notes_edit", { id: N(10), old_text: "hat", new_text: "cap", expected_modified: T(3) })).error, /changed since it was read/);

  setFakeFixtures(fixtures({ osascript: { "notes.get": [{ match: { id: N(10) }, output: note(TAGGED) }] } }));
  assert.match((await call("notes_edit", { id: N(10), old_text: "hat", new_text: "cap", expected_modified: T(5) })).error, /has tags/);
  assert.match((await call("notes_replace", { id: N(10), markdown: "new", expected_modified: T(5) })).error, /has tags/);
});

test("notes_read lists tags when the note has inline items", async () => {
  setFakeFixtures(fixtures({
    osascript: { "notes.get": [{ match: { id: N(10) }, output: note(TAGGED) }] },
    shortcuts: { "Kairos: Read Note": [{ output: "matches: 1\nTake 2 towels and a hat.\n\n#trip #draft" }] },
  }));
  const r = await server()("notes_read", { id: N(10) });
  assert.deepEqual(r.tags, ["trip", "draft"], r.error);
  assert.equal(r.tags_note, undefined);
});

test("notes_tag: success is claimed only when the note's own tags show the change", async () => {
  // The shortcut says matches: 1, but the note's tags stay as they were.
  const fx = fixtures({ shortcuts: { "Kairos: Tag Note": [{ output: "matches: 1" }] } });
  setFakeFixtures(fx);
  const r = await server()("notes_tag", { id: N(10), add: ["draft"] });
  assert.match(r.error, /tags of the note "Packing list" did not change.*another note/s);
  assert.equal((await server()("kairos_activity", { since: "2020-01-01" })).total, 0, "nothing logged");
});
