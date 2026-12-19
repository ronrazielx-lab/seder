# Seder: plan for "one place for my life"

Draft from our conversation on 2026-12-19.

## Goal

Everything I have to do in one place I can trust: daily routines with times, tasks, shopping, and the things that
arrive by Gmail and WhatsApp. I talk to it ("add X by Thursday", "what do I have today?") and it never forgets.
A nice-looking screen comes later; talking to it comes first.

## Where things live

| Part | Where | Why |
|---|---|---|
| Timed things (routines, appointments, "pick up Neil at 4") | Google Calendar, personal account | Alarms on every device, already on the phone |
| To-dos, with or without a date | Google Tasks, personal account, lists such as Inbox / Shopping / Work | No date → Inbox, sorted later |
| Running log (what came in, what was done) and WhatsApp/Gmail findings | One file in Google Drive, personal account | A plain record any assistant can read |
| The code | GitHub `ronrazielx-lab/seder` | Can be changed from Claude, Codex or anywhere else |

Rule: **real data only ever goes into the personal Google account.** This work Claude account builds and fixes the
code using a separate test Google account. The everyday assistant (the personal ChatGPT, or anything else later)
is the only thing connected to the real account. Nothing is locked into one app: Google's own Calendar and Tasks
apps show the same data.

## The pieces

1. **Capture on the phone (Seder).** Open Seder, tap the mic, say "add … by Thursday". Seder already parses
   Hebrew and English into a task, date and time. Change: instead of saving only to the phone, it signs in to
   Google and writes tasks to Google Tasks and timed items to Google Calendar. This still needs no server: the
   page signs in with Google directly and calls Google from the phone.
2. **Daily check-in by voice.** In the morning I ask the personal assistant "what do I have today?" and it reads
   Calendar + Tasks + the log. Seder's own 08:00 plan and 21:00 close-the-day review stay too, now reading from Google.
3. **Gmail.** Once a day, new mail in the personal Gmail is checked for things I need to do (client requests,
   bills, appointments) and proposed as tasks. I confirm before they're added.
4. **WhatsApp.** Once a day, or when the computer opens, a small script on my PC opens WhatsApp Web in Chrome
   (already logged in), reads only the *new* messages in a few chosen chats (my note-to-self chat, my wife,
   clients) and writes them to the Drive log. The morning check-in then turns them into tasks and shopping items.
   Read-only, once a day, a handful of chats. WhatsApp doesn't allow automation, so there is a small risk of the
   account being flagged; keeping it this light keeps the risk low. Backup path that carries no risk: share a
   message into Seder from WhatsApp (the Android app already supports this).
5. **Nice UI.** Last. Seder's screens, reading from Google.

## Order of work

1. ☑ Get the repo writable from Claude and put this plan in it.
2. ☐ Seder ↔ Google: sign in, write tasks/events, read today's list. Tested with the test account.
3. ☐ Switch Seder's morning plan / evening review / "מה נשאר?" to read from Google.
4. ☐ Gmail daily scan → proposed tasks.
5. ☐ WhatsApp Web daily read → Drive log.
6. ☐ Connect the real personal account to the everyday assistant; check it can read Calendar, Tasks and Drive.
7. ☐ UI polish.

## Needs Ron (things only you can do)

- **A test Google account** (a new free Gmail) for building and testing, so the real one is never connected here.
- **A Google Cloud project in your personal account** with the Tasks + Calendar APIs turned on and an OAuth
  "web" client for `https://ronrazielx-lab.github.io`. About 10 minutes; I'll write click-by-click steps when we
  get there. The client ID is not a secret.

## Open questions

- **Can the personal ChatGPT read Google Tasks?** It connects to Gmail, Calendar and Drive, but I haven't checked
  Tasks. If it can't, keep to-dos in a Drive sheet or file instead. Check before step 2 sets the format in stone.
- **The Android app (Capacitor)** lives only on the PC (`C:\Users\ronra\Android\seder-native`). Google sign-in
  inside an Android app works differently from the web page. For now the web app is the main one; later, put the
  Android project on GitHub so it can be changed from here too.
- **Data already in Seder** on the phone: import it into Google once, from a backup file.
