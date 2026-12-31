# מייק (Mike) backend (Google Apps Script)

Runs inside Ron's own Google account and is the only code that touches his Google data. Seder sends it requests
with a shared secret. It writes and reads:

| Seder item | Google |
|---|---|
| task with a date | Tasks → "My Tasks", due that day; an hour is kept as a `⏰ 17:30` line in the task's notes |
| task marked for the calendar | Calendar event (default calendar), tagged `seder=<id>`; removed when the task is done |
| task without a date | Tasks → "Inbox" |
| shopping item | Tasks → "Shopping" |
| note | a row in the log |
| anything added / done / deleted | a row in the "Seder log" spreadsheet in Drive |

Changes made in Google (Calendar, Tasks, or an assistant connected to the account) flow back to Seder on its next
sync: done, moved, renamed, deleted, and new items. Seder keeps working offline and sends what changed later.

## Install (once)

1. script.google.com → New project, named "סדר". Paste `Code.gs`. Project settings → show `appsscript.json`, paste it.
2. Run `setup` and approve the permission screen (Tasks, Calendar, Sheets). It creates the Inbox and Shopping
   lists, the log, and the shared secret.
3. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone → Deploy. Copy the `/exec` URL.
4. Run `showSecret` for the secret. The connect link is
   `https://ronrazielx-lab.github.io/seder/#connect=<base64url of {"u": "<exec URL>", "k": "<secret>"}>`.
   Opening it on the phone connects Seder; in the Android app, paste it under Settings → Google.

Anyone with the URL and the secret can read and change these lists, so treat the link like a password.
`rotateSecret` makes a new one (every phone must then connect again).

To update the code: paste the new `Code.gs`, then Deploy → Manage deployments → edit → Version: New version.
The URL stays the same.

## API (POST, body is JSON sent as text/plain)

`{secret, action, data}` → `{ok, ...}`. Actions: `ping`; `put {item, ref?}` → `{ref}`; `remove {ref, text?}`;
`batch {v, ops:[{op:'put'|'remove', ...}]}` → `{results}` (`v: 4` = the app knows that only marked tasks go into the
calendar); `sync` → `{tasks, events, agenda, agendaWindow, window}` (`agenda` is the calendar for about five months
around today); `agenda {from, to}` for other dates; `log {source, kind, text, status?}`.

## Version 5

- Emails are no longer turned into tasks. The daily run only archives old Promotions. (Script property `GMAIL_TASKS` = `on` brings the scan back.)
- `autoClean {dry}`: moves every task the Gmail scan made (📧 title or a mail link in its notes) to the Google Tasks list "Mike removed", which Mike never reads. Counts only.
- Chat: `chatAsk {id, q, ctx, hist}` queues a question, `chatGet {ids}` returns answers and whether the PC is on, `chatTake` / `chatDone` are for the PC (`seder-codex/chat.mjs`, Codex CLI). Questions and answers live only in the script cache.
