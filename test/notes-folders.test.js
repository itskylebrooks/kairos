// Notes folder tools and bulk moves through the server: logged, undoable, refusals.
// Invented folders and notes only.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { activityDir } from "../src/lib/activity.js";
import { readConfig } from "../src/lib/config.js";
import { setFakeFixtures } from "../src/lib/fake.js";
import { createServer } from "../src/server.js";

beforeEach(() => rmSync(activityDir(), { recursive: true, force: true }));
afterEach(() => setFakeFixtures(null));

const ACC = "x-coredata://TEST/ICAccount/p1", ACC2 = "x-coredata://TEST/ICAccount/p2";
const F = (n) => `x-coredata://TEST/ICFolder/p${n}`;
const N = (n) => `x-coredata://TEST/ICNote/p${n}`;
const folder = (n, name, container, count = 0, extra = {}) => ({ id: F(n), name, shared: false, container, account: ACC, count, ...extra });
const BASE = [
  folder(1, "Recently Deleted", ACC),
  folder(2, "Notes", ACC),
  folder(5, "Projects", ACC),
  folder(6, "Old", F(5)),
  folder(7, "Team", ACC, 0, { shared: true }),
];
const tree = (folders) => ({ accounts: [{ id: ACC, name: "iCloud", default_folder: F(2) }, { id: ACC2, name: "On My Mac", default_folder: F(20) }], default_account: ACC, folders: [...folders, { id: F(20), name: "Notes", shared: false, container: ACC2, account: ACC2, count: 0 }] });
const row = (n, folderId, extra = {}) => ({ id: N(n), name: `Note ${n}`, folder: folderId, created: "2030-01-02T07:00:00.000Z", modified: "2030-01-02T07:00:00.000Z", locked: false, shared: false, text: null, ...extra });

function server(env = {}) {
  const s = createServer({ config: readConfig({ KAIROS_APPS: "notes", KAIROS_WRITE: "notes", ...env }) });
  return async (name, args) => {
    const res = await s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return res.result.isError ? { error: res.result.content[0].text } : res.result.structuredContent;
  };
}
const calls = (fx, name) => (fx.calls?.osascript ?? []).filter((c) => c.name === name).map((c) => c.input);

/* ---------- create ---------- */

test("folder create: top level in the default account or inside a parent, logged, undo deletes it while empty", async () => {
  const withNew = tree([...BASE, folder(9, "📚️ Bücher", F(5))]);
  const fx = {
    osascript: {
      "notes.folders": [{ once: true, output: tree(BASE) }, { output: withNew }],
      "notes.folder_create": [{ output: { id: F(9), name: "📚️ Bücher" } }],
      "notes.folder_delete": [{ output: { deleted: true } }],
    },
  };
  setFakeFixtures(fx);
  const call = server();
  const r = await call("notes_folder_create", { name: "  📚️ Bücher ", parent: "Projects" });
  assert.equal(r.created, true, r.error);
  assert.equal(r.path, "iCloud/Projects/📚️ Bücher");
  assert.equal(r.confirmation, undefined, "creating is one step");
  assert.deepEqual(calls(fx, "notes.folder_create")[0], { name: "📚️ Bücher", parent: F(5), account: null }, "the name reaches Notes exactly, trimmed");

  const p = await call("kairos_undo", { id: r.activity_id });
  assert.match(p.preview, /Delete the folder iCloud\/Projects\/📚️ Bücher that Kairos created/);
  const done = await call("kairos_undo", { id: r.activity_id, confirmation: p.confirmation });
  assert.equal(done.undone, r.activity_id, done.error);
  assert.deepEqual(calls(fx, "notes.folder_delete"), [{ id: F(9) }]);
});

test("folder create: top level goes to the default account; refusals change nothing", async () => {
  const fx = {
    osascript: {
      "notes.folders": [{ output: tree(BASE) }],
    },
  };
  setFakeFixtures(fx);
  const call = server();
  assert.match((await call("notes_folder_create", { name: "projects" })).error, /already a folder "iCloud\/Projects"/);
  assert.match((await call("notes_folder_create", { name: "Old", parent: "Projects" })).error, /already a folder "iCloud\/Projects\/Old"/);
  assert.match((await call("notes_folder_create", { name: "A/B" })).error, /must not contain "\/"/);
  assert.match((await call("notes_folder_create", { name: "   " })).error, /must not be empty/);
  assert.match((await call("notes_folder_create", { name: "Recently Deleted" })).error, /already a folder "iCloud\/Recently Deleted"/);
  assert.match((await call("notes_folder_create", { name: "recently deleted", account: "On My Mac" })).error, /trash folder/);
  assert.match((await call("notes_folder_create", { name: "X", parent: "Recently Deleted" })).error, /Recently Deleted/);
  assert.match((await call("notes_folder_create", { name: "X", parent: "Team" })).error, /shared with other people.*allow_shared: true/s);
  assert.match((await call("notes_folder_create", { name: "X", parent: "Projects", account: "iCloud" })).error, /parent or account, not both/);
  assert.match((await call("notes_folder_create", { name: "X", account: "Exchange" })).error, /No Notes accounts named "Exchange"/);
  assert.equal(calls(fx, "notes.folder_create").length, 0, "nothing created");

  const inbox = { id: F(9), name: "Inbox", shared: false, container: ACC, account: ACC, count: 0 };
  const fx2 = {
    osascript: {
      "notes.folders": [{ once: true, output: tree(BASE) }, { once: true, output: tree([...BASE, inbox]) }, { once: true, output: tree([...BASE, inbox]) }, { output: tree([...BASE, inbox, { ...inbox, id: F(10), container: ACC2, account: ACC2 }]) }],
      "notes.folder_create": [{ match: { account: ACC }, output: { id: F(9), name: "Inbox" } }, { match: { account: ACC2 }, output: { id: F(10), name: "Inbox" } }],
    },
  };
  setFakeFixtures(fx2);
  assert.equal((await call("notes_folder_create", { name: "Inbox" })).path, "iCloud/Inbox");
  assert.deepEqual(calls(fx2, "notes.folder_create")[0], { name: "Inbox", parent: null, account: ACC });
  assert.equal((await call("notes_folder_create", { name: "Inbox", account: "On My Mac" })).path, "On My Mac/Inbox");
  assert.deepEqual(calls(fx2, "notes.folder_create")[1], { name: "Inbox", parent: null, account: ACC2 });
});

/* ---------- rename ---------- */

test("folder rename: previewed, emoji kept exactly, logged, undo renames back unless renamed again", async () => {
  const renamed = tree(BASE.map((f) => (f.id === F(5) ? { ...f, name: "🗂️ Projekte" } : f)));
  const fx = {
    osascript: {
      "notes.folders": [{ once: true, output: tree(BASE) }, { once: true, output: tree(BASE) }, { output: renamed }],
      "notes.folder_rename": [{ output: { name: "🗂️ Projekte" } }],
    },
  };
  setFakeFixtures(fx);
  const call = server();
  const p = await call("notes_folder_rename", { folder: "Projects", new_name: "🗂️ Projekte" });
  assert.match(p.preview, /Rename the folder iCloud\/Projects to "🗂️ Projekte"/, p.error);
  assert.equal(calls(fx, "notes.folder_rename").length, 0, "a preview writes nothing");
  const r = await call("notes_folder_rename", { folder: "Projects", new_name: "🗂️ Projekte", confirmation: p.confirmation });
  assert.equal(r.renamed, true, r.error);
  assert.equal(r.path, "iCloud/🗂️ Projekte");
  assert.deepEqual(calls(fx, "notes.folder_rename"), [{ id: F(5), name: "🗂️ Projekte" }]);

  const u = await call("kairos_undo", { id: r.activity_id });
  assert.match(u.preview, /back to "Projects"/, u.error);
  const done = await call("kairos_undo", { id: r.activity_id, confirmation: u.confirmation });
  assert.equal(done.undone, r.activity_id, done.error);
  assert.deepEqual(calls(fx, "notes.folder_rename").at(-1), { id: F(5), name: "Projects" });
});

test("folder rename: refused for the default folder, Recently Deleted, name clashes and shared folders", async () => {
  setFakeFixtures({ osascript: { "notes.folders": [{ output: tree(BASE) }] } });
  const call = server({ KAIROS_CONFIRM: "off" });
  assert.match((await call("notes_folder_rename", { folder: F(2), new_name: "Main" })).error, /default folder/);
  assert.match((await call("notes_folder_rename", { folder: F(1), new_name: "Bin" })).error, /Recently Deleted cannot be renamed/);
  assert.match((await call("notes_folder_rename", { folder: "Projects", new_name: "TEAM" })).error, /already a folder "iCloud\/Team"/);
  assert.match((await call("notes_folder_rename", { folder: "Team", new_name: "Crew" })).error, /shared with other people/);
});

/* ---------- delete ---------- */

test("folder delete: refused while it or a subfolder holds notes, listing what is inside", async () => {
  const full = tree(BASE.map((f) => (f.id === F(6) ? { ...f, count: 3 } : f)));
  const fx = { osascript: { "notes.folders": [{ output: full }] } };
  setFakeFixtures(fx);
  const call = server();
  const r = await call("notes_folder_delete", { folder: "Projects" });
  assert.match(r.error, /Nothing was deleted: iCloud\/Projects is not empty\. Still inside: iCloud\/Projects\/Old \(3 notes\)/);
  assert.match((await call("notes_folder_delete", { folder: "Notes" })).error, /"Notes" matches 2 folders/);
  assert.match((await call("notes_folder_delete", { folder: F(2) })).error, /default folder/);
  assert.equal(calls(fx, "notes.folder_delete").length, 0);
});

test("folder delete: an empty folder and its empty subfolders go deepest first, count once against the limit, undo recreates them", async () => {
  const gone = tree(BASE.filter((f) => f.id !== F(5) && f.id !== F(6)));
  const back = tree([...BASE.filter((f) => f.id !== F(5) && f.id !== F(6)), folder(30, "Projects", ACC), folder(31, "Old", F(30))]);
  const fx = {
    osascript: {
      "notes.folders": [{ once: true, output: tree(BASE) }, { once: true, output: tree(BASE) }, { once: true, output: gone }, { once: true, output: gone }, { once: true, output: gone }, { output: back }],
      "notes.folder_delete": [{ output: { deleted: true } }],
      "notes.folder_create": [{ match: { name: "Projects" }, output: { id: F(30), name: "Projects" } }, { match: { name: "Old" }, output: { id: F(31), name: "Old" } }],
    },
  };
  setFakeFixtures(fx);
  const call = server();
  const p = await call("notes_folder_delete", { folder: "Projects" });
  assert.match(p.preview, /Delete the empty folder iCloud\/Projects and its 1 empty subfolder \(Old\)/, p.error);
  const r = await call("notes_folder_delete", { folder: "Projects", confirmation: p.confirmation });
  assert.equal(r.deleted, true, r.error);
  assert.deepEqual(calls(fx, "notes.folder_delete"), [{ id: F(6) }, { id: F(5) }], "deepest first");

  const log = await call("kairos_activity", { since: "2020-01-01" });
  assert.equal(log.changes[0].action, "folder_delete");

  const u = await call("kairos_undo", { id: r.activity_id });
  assert.match(u.preview, /Create the folder "Projects" again in the top level of iCloud with its 1 subfolder/, u.error);
  const done = await call("kairos_undo", { id: r.activity_id, confirmation: u.confirmation });
  assert.equal(done.undone, r.activity_id, done.error);
  assert.deepEqual(calls(fx, "notes.folder_create"), [{ name: "Projects", parent: null, account: ACC }, { name: "Old", parent: F(30), account: null }]);
});

test("folder delete counts against the removal limit", async () => {
  setFakeFixtures({ osascript: { "notes.folders": [{ output: tree(BASE) }], "notes.folder_delete": [{ output: { deleted: true } }] } });
  const s = createServer({ config: readConfig({ KAIROS_APPS: "notes", KAIROS_WRITE: "notes", KAIROS_CONFIRM: "off" }), maxRemovals: 0 });
  const res = await s.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "notes_folder_delete", arguments: { folder: "Old" } } });
  assert.match(res.result.content[0].text, /Removal limit reached/);
});

/* ---------- bulk moves ---------- */

test("move many: one call, one log entry; undo moves back what is still there and leaves the rest", async () => {
  const before = [row(1, F(6)), row(2, F(6)), row(3, F(5))];
  const after = before.map((n) => ({ ...n, folder: F(5) }));
  const later = after.map((n) => (n.id === N(2) ? { ...n, folder: F(2) } : n)); // the user moved note 2 on
  const fx = {
    osascript: {
      "notes.folders": [{ output: tree(BASE) }],
      "notes.scan": [{ once: true, output: before }, { once: true, output: after }, { output: later }],
      "notes.move_many": [{ output: [] }],
    },
  };
  setFakeFixtures(fx);
  const call = server();
  const r = await call("notes_move_many", { ids: [N(1), N(2), N(3), N(1)], folder: "Projects" });
  assert.equal(r.moved, 2, r.error);
  assert.equal(r.already_there, 1);
  assert.deepEqual(calls(fx, "notes.move_many")[0], { moves: [{ id: N(1), folder: F(5) }, { id: N(2), folder: F(5) }] });
  const log = await call("kairos_activity", { since: "2020-01-01" });
  assert.equal(log.total, 1);
  assert.match(log.changes[0].summary, /Moved 2 notes from iCloud\/Projects\/Old \(2\) to iCloud\/Projects/);

  const u = await call("kairos_undo", { id: r.activity_id });
  assert.match(u.preview, /Move 1 note back .*1 note stay.*"Note 2" was moved again since/s, u.error);
  await call("kairos_undo", { id: r.activity_id, confirmation: u.confirmation });
  assert.deepEqual(calls(fx, "notes.move_many").at(-1), { moves: [{ id: N(1), folder: F(6) }] });
});

test("move many: one refused note stops the whole batch; bad input is refused", async () => {
  const fx = {
    osascript: {
      "notes.folders": [{ output: tree(BASE) }],
      "notes.scan": [{ output: [row(1, F(6)), row(2, F(1)), row(3, F(20)), row(4, F(7))] }],
      "notes.move_many": [{ output: [] }],
    },
  };
  setFakeFixtures(fx);
  const call = server();
  assert.match((await call("notes_move_many", { ids: [N(1), N(2)], folder: "Projects" })).error, /Nothing was moved: "Note 2" is in Recently Deleted/);
  assert.match((await call("notes_move_many", { ids: [N(1), N(3)], folder: "Projects" })).error, /"Note 3" is in the account "On My Mac"/);
  assert.match((await call("notes_move_many", { ids: [N(1)], folder: F(1) })).error, /does not move notes to Recently Deleted/);
  assert.match((await call("notes_move_many", { ids: [N(4)], folder: "Projects" })).error, /shared with other people/);
  assert.match((await call("notes_move_many", { ids: [N(1), N(99)], folder: "Projects" })).error, /no note with id .*p99/);
  assert.match((await call("notes_move_many", { ids: ["Note 1"], folder: "Projects" })).error, /not a note id/);
  assert.match((await call("notes_move_many", { ids: [], folder: "Projects" })).error, /1 to 50/);
  assert.match((await call("notes_move_many", { ids: Array.from({ length: 51 }, (_, i) => N(i)), folder: "Projects" })).error, /1 to 50/);
  assert.equal(calls(fx, "notes.move_many").length, 0);
});

test("move folder contents: flattens subfolders, at most 100 per call, says how many are left", async () => {
  const many = Array.from({ length: 103 }, (_, i) => row(100 + i, i % 2 ? F(6) : F(5)));
  const fx = {
    osascript: {
      "notes.folders": [{ output: tree(BASE) }],
      "notes.scan": [
        { match: { folders: [F(5), F(6)] }, output: many },
        { output: many.map((n, i) => (i < 100 ? { ...n, folder: F(2) } : n)) },
      ],
      "notes.move_many": [{ output: [] }],
    },
  };
  setFakeFixtures(fx);
  const call = server();
  const r = await call("notes_move_folder_contents", { source: "Projects", destination: F(2), include_subfolders: true });
  assert.equal(r.moved, 100, r.error);
  assert.equal(r.remaining, 3);
  assert.deepEqual(r.subfolders_kept, ["iCloud/Projects/Old"]);
  assert.equal(r.notes.length, 50, "the listing in the result is capped");
  assert.equal(r.notes_not_listed, 50);
  assert.equal(calls(fx, "notes.move_many")[0].moves.length, 100);
});

test("move folder contents without subfolders, and an empty folder changes nothing", async () => {
  const fx = { osascript: { "notes.folders": [{ output: tree(BASE) }], "notes.scan": [{ match: { folders: [F(6)] }, output: [] }] } };
  setFakeFixtures(fx);
  const call = server();
  const r = await call("notes_move_folder_contents", { source: "Old", destination: "Projects" });
  assert.equal(r.moved, 0, r.error);
  assert.equal(r.activity_id, undefined, "nothing moved, nothing logged");
  assert.match((await call("notes_move_folder_contents", { source: "Recently Deleted", destination: "Projects" })).error, /out of Recently Deleted/);
});
