# Changelog

## Unreleased

**Music play log**
- New command `src/cli/music-import.js`: import Apple's data export (privacy.apple.com, "Apple Media Services information") into the play log, as exact plays from before the first snapshot. Only time, seconds listened, song, artist and album are kept. `music_history_top` and `music_history_timeline` use imported plays before the first snapshot and report them (`exported_plays`, `not_in_library_plays`, `coverage.export`); `music_history_status` shows the import.

**Fixes from the code review (REVIEW.md)**
- **Notes: a write can no longer land in another note.** Shortcuts finds notes by searching titles and text, not by exact title, so its one match could be a different note that mentions the same words (possible when the target was created or renamed seconds earlier). Before every write Kairos now checks that the note Shortcuts finds is the target, and refuses otherwise; after the write it checks that the text (or tag) arrived in the note itself and no longer reports success when it did not.
- **Notes: `notes_replace` and `notes_edit` no longer empty a note they cannot write to.** The check above runs before anything is cleared. Before, such a note was emptied, the write refused, and the old text put back by script, which lost title and heading styles and checklists.
- **Notes: `notes_replace` refuses notes whose checklist ticks cannot be read**, as `notes_edit` already did and the README said.
- Notes: renaming through `notes_replace` no longer waits for Shortcuts to learn the new title; the Markdown title line renames the note.
- **The removal limit now holds for `notes_trash` and for calls sent together.** One step removing tools (`notes_trash`) were never checked against the limit of 20 per hour, and calls sent at the same moment could all pass the check before any of them was logged. Changes now run one at a time, in the order they arrive, each checked against a log that holds every earlier change. A removal whose log entry cannot be written still counts.
- Changes no longer run at the same moment: two scripts writing to Notes at once could jam it.
- **Paging: no notes skipped when a list is cut to fit one result.** A default `notes_list` can exceed the result size (43 of 50 notes fit on a large library), and its `limit: 50` then suggested continuing at offset 50, which skipped the notes left out. A cut list now reports the `offset` it starts at and, as `limit`, the number of items it holds, so continuing by offset and continuing by cursor give the same notes.
- **Text from other people is cleaned in more places.** Previews, error messages and activity log summaries quote titles and subjects; they now have invisible characters removed, and `kairos_activity` marks a change `from_others` when it touched an item holding other people's text. Names of calendars, folders, lists and mailboxes (which a subscribed calendar or a shared folder gets from someone else) are cleaned too. More invisible characters are removed: the variation selector supplement, blank filler letters and deprecated format characters.
- **Calendar: marking no longer fails open.** When the calendar list cannot be read, every event is marked `from_others` and the result says why, instead of none being marked. A calendar subscribed minutes ago is recognised at once.
- Mail: reading a message with tens of thousands of quoted lines no longer stalls Kairos for seconds.
- Mail and Notes: lists read field by field are checked to line up, so a message or note arriving in that moment can no longer put a subject or title next to another item's id.
- `mail_search` names mailboxes Mail would not read (`skipped_mailboxes`) instead of leaving them out silently.
- Mail: a message without a Message-ID header can still be moved or marked, but the change is logged as not undoable, because such a message cannot be found again safely.
- `calendar_read` and `reminders_read`: search ignores accents like every other search ("cafe" finds "Café", "елка" finds "Ёлка").
- **Installer: the private Node is pinned.** One Node.js version with its checksum written in `install.sh`, as for the EventKit helper. Before, the newest 24.x and its checksum file came from the same server in the same run, which only caught a broken download.
- README and SECURITY.md now say plainly that a program already running as you can borrow the permissions granted to Kairos, and what to do about it.
- Smaller hardening: lists in arguments are checked entry by entry; text too large for one script call is refused with a clear message; only real permission failures are reported as such; too much output is no longer reported as a timeout; short blocking commands have a timeout; a stray internal error no longer ends the server; the health check's removal count includes deleted folders.
- Note backups hold full note text and are now removed after 90 days (before: only the newest 100 were kept, however old).
- `notes_move` compares accounts by id, like the bulk moves, not by name.
- `mail_read` marks the user's own sent mail `from_others` when it is returned with someone else's quoted text (`include_quoted`).
- Dates: a local time that does not exist (02:30 on the night the clocks go forward) is refused instead of silently becoming 03:30, and loose forms like "March 3" are no longer guessed at.
- `notes_read` reads a note through the read shortcut once, not twice, when it has both lists and tags, and no longer takes ticks or tags from another note.

**Organizing Notes**
- New tools `notes_folder_create`, `notes_folder_rename` and `notes_folder_delete`: create a folder at the top level or inside another, rename it in place (emoji and accents are kept exactly), and delete a folder only when it and all its subfolders hold no notes; otherwise Kairos lists what is still inside and deletes nothing. Every change is logged and `kairos_undo` takes it back (a deleted folder comes back empty, with a new id). Renaming and deleting follow the previews setting; deleting counts against the removal limit.
- New tools `notes_move_many` (up to 50 notes, by id) and `notes_move_folder_contents` (every note of a folder, optionally from all its subfolders, to flatten them; 100 per call): one call and one log entry per batch, undone note by note. If one note in a batch is refused, none is moved.
- Folders cannot be moved into other folders: Notes breaks a folder that a script moves (it disappears from the sidebar), so Kairos does not offer it. Move the notes instead and delete the empty folder.

**Changing notes**
- New tool `notes_tag`: add and remove real Notes tags (writing "#tag" as text never made one). One step, logged, undo puts the tags back. `notes_read` now lists a note's tags.
- `notes_append` can write right under the title (`position: "start"`).
- New tool `notes_edit`: change one exact passage of a note, like find and replace, with a preview, a private backup and undo. It rebuilds the note the same safe way as `notes_replace`, so the same notes are refused.
- Two new shortcuts, "Kairos: Prepend to Note" and "Kairos: Tag Note": run `./install.sh` and click Add Shortcut for each.
- Not possible on macOS 27, because Shortcuts on the Mac refuses those actions: links between notes, inserting under a particular heading, renaming a note without rewriting it, ticking a single checklist item.

**Fixes**
- **Notes:** `notes_replace` silently removed a note's tags, which scripting cannot see. It now refuses notes with tags, and undoing an append to such a note is refused too.

**Faster Notes**
- Folder lists, note lists and search read every folder at once instead of one by one: on a library of 580 notes in 62 folders, listing folders went from about 5 s to 0.35 s, and listing or searching notes from about 2 s to under 1 s.

**Docs**
- Block quotes and inline code do show in Notes on macOS 27; Kairos reads them back as plain text, so replacing a note drops that styling. The tool descriptions and `kairos_help` say so.

## 1.0.0 (2026-10-05)

**Version 1.0**
- The core is complete and stable for daily use: Calendar, Reminders, Contacts, Notes, Mail and Music on your Mac, safe writes with previews (or without, if you choose), a log of every change with undo, never a permanent delete, a removal limit enforced by Kairos, the health check, `kairos_help`, and the dictation inbox recipe.
- From 1.0 on, tool names and settings stay stable; changes that break them will be announced as such.
- Known limits are listed in the README ("Known limits of 1.0"); the biggest, the third party Calendar and Reminders helper, is the next step.

**Docs**
- README: "Claude on your iPhone": Kairos works only in the Claude app on the Mac; a chat continued on the iPhone cannot use it. A ready-made line for Claude's personal preferences makes Claude aware of that on every device. Kairos' instructions and `kairos_help` say the same.

## 0.16.0 (2026-10-05)

**What can Kairos do?**
- New tool `kairos_help`: ask Claude "what can you do with Kairos?" and it answers from an overview of your setup: per app what Kairos reads and writes, example requests, and the limits. Only apps and write permissions you switched on are listed. It loads only when asked, so it costs nothing in other chats.

**Docs**
- The dictation routine in the README also carries out spoken commands: a dictation that starts with "Claude" is done with Kairos' tools at the next run; any other dictation is never treated as a command.

## 0.15.0 (2026-10-05)

**A limit on removals**
- Kairos now removes at most 20 items per hour: notes deleted, events and reminders deleted, mail moved to the Trash. A call that would go over is refused by the Kairos server before anything happens, so a confused or fooled Claude cannot remove more, whatever it was told. The count comes from the activity log, so a restart or a new chat does not reset it. Creating, moving, archiving and marking are not counted, and undo is never limited.
- The limit is fixed in Kairos' code on purpose, not a setting Claude could change. The health check shows it and how many removals the last hour holds. The dictation routine prompt in the README stops at the limit and leaves the rest for its next run.
- README: a scheduled task gets no folder or an empty one of its own, never the Kairos folder, so it can only use Kairos' tools and never change Kairos' own files.

## 0.14.0 (2026-10-05)

**Mail housekeeping**
- New tools `mail_trash`, `mail_archive` and `mail_mark`: move 1 to 10 messages, by id, to their account's own Trash or Archive, or mark them read or unread. Never a permanent delete: nothing empties the Trash, and no Mail script can delete a message (a test checks this). Every call is logged; `kairos_undo` moves the messages back or sets their read state back. They follow the previews setting: a preview first when it is on, at once when it is off.
- Each account's real Trash is taken from Mail's combined Trash, so an account with both "Trash" and "Deleted Messages" is never guessed; an account without exactly one Archive mailbox is refused.
- Moved messages get new ids, which the result lists; undo finds them by their Message-ID. Undo of a move waits until the move is a minute old, because moving straight back can leave a copy behind on IMAP servers.

**Fixes**
- **Mail:** search no longer lists the leftover copies a move leaves behind on IMAP accounts (flagged deleted, until the server cleans them up).

## 0.13.0 (2026-10-05)

**Previews are now a setting**
- New setting `KAIROS_CONFIRM` (installer: `./install.sh --confirm off`). On, the default, works as before: changes and deletes show a preview and wait for your yes. Off: they act at once, in one step, and Claude reports afterwards what changed. Everything else stays: every change is logged and can be undone, nothing is deleted permanently, shared places need agreement, and text from others is still marked as data.
- The installer asks once when some app may write, and keeps the answer; the health check shows the setting; Claude's instructions and the tool descriptions follow it.

## 0.12.1 (2026-10-05)

**Fixes**
- **Notes:** folder names with emoji were found only when typed exactly, including the invisible variation selector many emoji carry. Kairos now also finds "🎙️ Dictations" as "🎙 Dictations" or "Dictations", as long as that is unique; two folders that differ only by emoji are never guessed.

## 0.12.0 (2026-10-05)

**Notes**
- New tool `notes_trash`: moves one note, by id, to Recently Deleted. Never a permanent delete: Notes keeps it there for 30 days, the change is logged, and `kairos_undo` puts it back in its folder. One step, like moving, so a routine can delete processed notes on its own. Refused for locked notes; shared notes need agreement.

**Dictation inbox**
- The README recipe now needs one folder, Dictations: the routine deletes each processed dictation, and journal dictations become notes titled "Journal …" that an iPhone automation turns into Journal entries (Journal has no Shortcuts action on macOS 27).

**Shortcuts renamed**
- Kairos' shortcuts are now named "Kairos: Create Note", "Kairos: Append to Note" and "Kairos: Read Note". To update: run `./install.sh` and click Add Shortcut for each, then delete the old "Kairos Notes Create", "Kairos Notes Append" and "Kairos Notes Read" in the Shortcuts app (the installer and the health check point out any that are left). macOS asks "Always Allow" once more for the new ones.

**Fixes**
- **Notes:** a folder created moments ago was reported as unknown for up to a minute (Kairos keeps the folder list for 60 seconds). An unknown folder name now reads the list again once before giving up.

## 0.11.0 (2026-10-05)

**Notes**
- New tool `notes_move`: moves a note to another folder of the same account, by id. One step like creating, because nothing is lost: the move is logged and `kairos_undo` moves the note back (refused when it was moved again since). Refused for Recently Deleted and between accounts; shared places need agreement.

**Dictation inbox**
- A recipe in the README: Spokenly saves each recording into a Notes inbox through your own shortcut, and a Claude routine on the Mac sorts the inbox with Kairos' tools and files each original with `notes_move`. Kairos needs no setup of its own for it.

## 0.10.0 (2026-10-05)

**Health check**
- New tool `kairos_health`: ask Claude "is Kairos set up correctly?". It checks every enabled app's macOS permissions (Automation, Calendars, Reminders), Kairos' Notes shortcuts and their access to Notes, the private Node and the EventKit helper (against its pinned checksums), the settings, the privacy of Kairos' folders, and the Music play log, and gives a fix in plain words for each problem.
- The same check in the terminal, for when Kairos does not show up in Claude: `runtime/node-kairos src/cli/health.js`. It also checks Claude's config entry, and runs exactly as Kairos does under Claude, so permissions are checked for Kairos, not for Terminal.
- The installer runs it as its last step; macOS asks for missing permissions there.
- It only looks: Notes, Contacts and Calendar may open briefly and close again, Mail and Music are never opened, and the report holds no personal data.

**Changes**
- **Music play log:** a snapshot every hour while Music is open (before: every 3 hours), so the history knows more closely when songs were played. Only changed play counts are stored, so the log stays small.

**Fixes**
- **Notes:** the "Kairos Notes Read" shortcut waited for a person (a Shortcuts window) when no note matched the title, which could happen while `notes_replace` waited for a renamed note. It now reads a note only when exactly one matches. To update: delete "Kairos Notes Read" in the Shortcuts app, then run `./install.sh` and click Add Shortcut.
- **Music play log:** the background job skipped its hourly check when the hour fell into sleep, so after a nap the log could go hours without a check. It now runs every full hour and catches up once after the Mac wakes. Run `./install.sh` to update the job.

## 0.9.2 (2026-10-04)

**Large results come in parts**
- One result now holds at most 20,000 characters (before: 100,000), so a single answer no longer fills Claude's context. Change it with `KAIROS_MAX_RESULT_CHARS` (5,000 to 100,000) in the Claude config; the installer keeps that setting.
- A larger read result is no longer refused: it comes in parts. Lists are split between whole items (events, notes, messages, tracks), never inside one. One long text (a note, an email body, or a single oversized item in a list) is split by characters, at a line break where possible, and the result says so.
- Each part carries `paging` (what is paged, total, offset, returned, `has_more`) and a `cursor`; every read tool takes `cursor` to fetch the next part, only when Claude needs it.
- Sizes count characters as Claude receives them, so Cyrillic and other non Latin text counts one per character, not per byte; emoji are never cut in half.
- A finished write is still always reported as done, never hidden by the size limit.
- `notes_read` returns 12,000 characters of Markdown per part by default (before: 20,000), so a default part fits.

## 0.9.1 (2026-10-04)

Fixes from a security and bug review.

**Safety**
- **Mail:** a message is treated as your own only when it lies in a sent, drafts or outbox mailbox. Before, a forged sender address was enough for a message to skip the `from_others` marking.
- **Mail drafts:** each recipient entry is checked as a whole, so one entry can no longer carry a second, unchecked address; `from` must be one of your account addresses.
- **Invisible text:** Unicode tag characters (invisible copies of ASCII that a model still reads) and the Arabic letter mark are removed from text written by others.
- **Notes:** notes in a shared folder count as shared: they are marked `from_others`, and `notes_replace` refuses them.
- **Calendar:** an event id that stands for several occurrences is refused like a repeating event.
- **Arguments:** names such as `constructor` or `__proto__` no longer pass as known arguments.

**Bugs**
- **Calendar:** an all day event of several days was missing when only its last day was read; moving such an event across a clock change could shorten it by a day.
- **Notes and Music:** a bare `modified_until` or `until` date now includes that day, as everywhere else.
- **Dates:** times such as 18:75 or 24:00 are refused instead of rolling over.
- **Server:** when a finished write returns too much text, the result says the change was made, instead of an error that invites a repeat. A tool's own note is kept when the warning about text from others is added.

## 0.9.0 (2026-10-04)

The first public version. Tested on macOS 27 (Apple silicon).

**Apps**
- **Calendar:** list calendars, read events (all day events and time zones handled exactly), create, change and delete events by id. Repeating events are read but never changed.
- **Reminders:** list lists, read reminders with overdue computed by Kairos, create, change, complete and delete by id.
- **Contacts:** search (every word, accents ignored) and upcoming birthdays.
- **Notes:** folders, list and search (Recently Deleted left out), read as Markdown with checklist state, create, append and replace with real formatting through Kairos' own shortcuts.
- **Mail:** mailboxes, unread counts, search by subject, sender and recipients within a date range, read as plain text in parts, drafts and replies that are never sent.
- **Music:** now playing, recently played, most played, search, playlists, plus an opt in play log that turns play counts into a listening history.

**Safety**
- No Full Disk Access, stdio only, no network calls, a private Node binary that holds all macOS permissions.
- Writes opt in per app; changes and deletes take two steps with a preview and a one time confirmation.
- Text from other people marked and cleaned; results capped at 100,000 characters.
- Scripts fixed at startup, programs limited to an allowlist, never a shell.
- Writing into shared notes needs consent.
- An activity log of every change, kept 90 days, with a careful undo.

**Installer**
- One command: private Node.js 24 and the EventKit helper (both checksum verified), the Kairos shortcuts, a self test, write permissions per app, the optional play log, and the Claude config entry with a backup.

**Known limits** are listed in the [roadmap](docs/ROADMAP.md); most go away with Kairos' own EventKit helper, planned for 1.0.
