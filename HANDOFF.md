# Handoff: make Seder Ron's "one place for my life"

For a Claude Code session running on Ron's PC (Remote Control). Written 2026-12-19 by a cloud session that could
read and push the repos but could not touch Ron's computer or Google account. `PLAN.md` next to this file has the
same plan in more detail. Where they differ, this file wins.

## How Ron wants this done

**Ron does not want to do setup steps himself.** Do the clicking, pasting and configuring yourself: the terminal,
a browser you can drive (Claude in Chrome or Playwright with his Chrome profile), and editing files. Ask Ron only
for things that need him personally: signing in, approving a Google permission screen, confirming before
anything is sent or deleted. Keep those moments short and tell him exactly what to tap. He'd rather you pick the
best technical route than ask him to choose; explain your choice in one line.

He mostly wants to *talk* to it. Good-looking UI comes last.

## The goal (Ron's words, condensed)

Organize his life: things to do each day with times, tasks arranged properly, everything in one place, never
forget anything, a log he can trust forever. Tasks reach him by Gmail and WhatsApp, so both must feed in. On his
phone he wants to open an app, say "add X by Thursday" (or with no date: "just put it on the list"), and later
browse the list whenever he likes.

## Decisions already made

1. **Data lives in Ron's personal Google account** (the Gmail he uses for personal life), not inside any one app:
   - timed things (routines, appointments) → **Google Calendar**
   - to-dos → **Google Tasks**; no date → an "Inbox" list; also a "Shopping" list
   - a running log (what came in from WhatsApp/Gmail, what was done) → **one file in Google Drive**
   Google's own apps show the same data, so nothing is trapped in Seder.
2. **Privacy split.** The Claude account Ron built this with is a *work* account. His personal data should not
   flow through it day to day. Seder talks to Google directly from his phone (or through a script that lives in
   his own Google account). Claude builds the code but never reads his inbox or tasks. While doing setup in his
   browser, stay on setup pages; don't open or read his emails. If the session on the PC runs under the same work
   Claude account, say so to Ron once before the setup that touches his Google account.
3. **Everyday "someone to talk to"** will eventually be his personal ChatGPT connected to the same Google account.
   Open question: check whether it can read Google Tasks. If not, keep to-dos somewhere it can read (Calendar or
   a Drive sheet) and adjust.
4. **Build on Seder**, not from scratch. It already does Hebrew/English voice capture, reminders, nagging, a
   morning plan and an evening review.
5. **WhatsApp:** once a day (or when the PC starts), a small script on the PC opens WhatsApp Web in Chrome (already
   logged in), reads only *new* messages in a few chats (his note-to-self chat, his wife, clients), and appends
   them to the Drive log; the tasks and shopping items in them then become Google Tasks. Keep it read-only, once
   a day, few chats: WhatsApp's terms forbid automation, so there's a small risk of the account being flagged;
   tell Ron this once. The risk-free fallback already exists: Share from WhatsApp into the Seder Android app.
   Ask Ron which chats to read.

## Recommended technical route

**Backend = Google Apps Script web app in Ron's own Google account** (recommended over a Google Cloud OAuth client):

- No Cloud console, consent screen, test users or client ID. Create a project at script.google.com, paste the
  code, enable the advanced *Tasks* service in the editor, deploy it as a Web app ("Execute as: me"; access
  "Anyone", protected by a long random shared secret that Seder sends with every request), and approve the
  permission screen (Ron taps Allow).
- Built-in `CalendarApp`, `GmailApp`, `DriveApp` and the Tasks advanced service.
- **Time-driven triggers** run in Google's cloud with the phone off. Use them for the daily Gmail scan (new mail
  since the last run → candidate tasks in the log / Inbox list) and optionally to prepare the morning summary.
- Endpoints, roughly: `addTask`, `addEvent`, `today` (events + due tasks + overdue), `complete`, `postpone`,
  `delete`, `appendLog`, `inbox` (items waiting to be confirmed). Seder calls it with `fetch` POST using
  `Content-Type: text/plain` (avoids a CORS preflight; Apps Script redirects to googleusercontent, and fetch follows).
- Keep the script in the repo (e.g. `apps-script/Code.gs`) so it's versioned. Installing it with `clasp` is
  possible but needs the Apps Script API switched on in his account settings; pasting through the browser is fine.

**Gmail → tasks:** start with rules (sender lists for clients, keywords such as invoices, appointments, requests)
and put candidates in the Inbox list or log for Ron to confirm. Don't auto-add without confirmation at first. An
LLM can come later through his personal account if he wants it.

**Seder changes (`index.html`):**
- Settings: "Connect Google" = paste the web app URL + secret (or let the PC session fill them in through a link
  with the values in the URL fragment that Seder reads once and stores).
- When connected, `addItem` also writes to Google (a dated task, or a calendar event when it has a time);
  "מה יש לי היום?", the morning plan and the evening review read from `today`; done/postpone/delete go to Google too.
- Offline: queue writes in an outbox in localStorage and flush when online. Hive's `app/index.html` has a working
  outbox pattern to copy.
- Not connected = exactly today's behaviour, so the live app never breaks.
- One-time import of existing on-phone items (backup JSON → Google).

## Repo facts

- `github.com/ronrazielx-lab/seder`, PWA served by GitHub Pages **from `main`**:
  https://ronrazielx-lab.github.io/seder/. To publish: bump `VERSION` in `sw.js`, commit, push `main`.
- Work so far is on branch **`claude/exciting-newton-h0z41w`** (adds `PLAN.md` and this file). `main` is untouched.
- `index.html` (~1200 lines, plain JS, no build step): state is stored in `localStorage` under `seder.v1`
  (`load`/`save` near line 222), the date/time parser is `parseWhen` (~line 389), new items go through `addItem`
  (~line 562), and the Android/Capacitor bridge starts ~line 683.
- **Android app** (Capacitor wrapper: real alarms, share-to-Seder) lives only on the PC at
  `C:\Users\ronra\Android\seder-native`, not on GitHub. The APK gets copied to `Seder.apk` in the Manager folder on
  Google Drive. Its data is separate from the web app's. Suggest putting it in its own GitHub repo.
- `github.com/ronrazielx-lab/hive` is a different app (the couple's shared chores, Firebase). It isn't part of
  this, but its outbox and sync code is a useful reference.

## Order of work and when each step is done

1. **Apps Script backend** written in the repo, deployed in Ron's account, secret generated. *Done when:* a test
   call from the PC adds a task to Google Tasks and an event to Calendar, and `today` returns them.
2. **Seder connected** (on the branch; test locally with `python -m http.server 8766` and the PC browser).
   *Done when:* saying/typing "תזכיר לי מחר בשמונה להתקשר לאמא" creates a Calendar event, "לקנות חלב" lands in
   Shopping, an undated task lands in Inbox, and "מה יש לי היום?" reads them back. Then merge to `main` and publish,
   with Ron's OK.
3. **Ron's phone:** open the live app, connect it (ideally a link the PC session sends him), try one voice add.
4. **Gmail daily trigger** → candidates for confirmation. *Done when:* a test email from a client address shows up
   as a candidate the next run.
5. **WhatsApp Web daily reader** on the PC (Playwright, persistent Chrome profile, Windows Task Scheduler at
   logon/daily) → Drive log + Tasks. Ask which chats first.
6. **Android app** switched to the same backend (it shares `index.html`), rebuild the APK.
7. **Personal ChatGPT** connected to the Google account for the daily voice check-in; confirm it can see
   Calendar/Tasks.
8. UI polish.

Report to Ron after each step in one or two plain sentences: what works now, and anything he needs to tap.
