# מייק (Mike): a private personal assistant

One place for tasks, reminders, shopping and notes. You talk to it or type to it. It runs only on your phone,
with no server, no account and no AI service, so nothing you save leaves the device.

**Live:** https://ronrazielx-lab.github.io/seder/ (GitHub Pages, served from `main`). Only the app's code is
public; your tasks are stored on the phone that uses it.

Install: Android Chrome → menu → *Add to Home screen* / *Install app*. iPhone Safari → Share → *Add to Home Screen*.

**Android app (recommended on Android):** the same app wrapped as a real Android app, so reminders ring when the
app is closed and after a reboot, notification buttons work, and you can **share** text from WhatsApp, Gmail or any
app into it ("הוספה לסדר"). The project lives in `C:\Users\ronra\Android\seder-native` (see its README); the
latest build is copied to `Seder.apk` in the Manager folder on Google Drive. Its data is separate from the web
app's: move it with Save backup file / Load backup file.

## What you can say (Hebrew or English)

| You say | What happens |
|---|---|
| תזכיר לי מחר בשמונה בבוקר להתקשר לאמא | Reminder tomorrow 08:00, filed under משפחה |
| לקבוע תור לרופא שיניים | Task under בריאות; it asks "מתי?" and listens for the answer |
| לשלם חשבון חשמל ביום ראשון / עד 25/12 | Task with a date, under כסף |
| לאסוף את ניל בשעה 4 · בעוד שעתיים · הערב | Task with a time (a bare 1–6 means the afternoon) |
| לקנות חלב, ביצים ולחם | Three items on the shopping list |
| פתק: … / תזכור ש… | A note |
| מה יש לי היום? / מה נשאר? / מחר? / מה צריך לקנות? | Shows the list and reads it aloud |
| סיימתי להתקשר לאמא / קניתי חלב | Marks the closest match done |
| תדחה את הארנונה למחר / ליום ראשון | Moves it and counts the postponement |
| תמחק את … | Deletes it (with undo) |

English works the same way: "Remind me…", "Buy…", "Note:…", "What's left?", "Finished…", "Postpone… to Friday", "Delete…".
Anything else becomes a task. Areas are guessed from keywords (בריאות, כסף, רכב, עבודה, משפחה, בית, סידורים) and can be changed by tapping the task.

## Making sure it gets done

- **Every task gets a day.** Said without a time by voice, it asks "מתי?"; "לא משנה" or no answer puts it on today. Typed tasks without a date go on today.
- **Nagging.** A timed reminder repeats every 15 minutes (configurable) until you tap בוצע, snooze it, or move it to tomorrow.
- **Morning plan.** At 08:00 a summary of the day, with a button that reads it to you.
- **Close the day.** At 21:00 everything still open is listed with מחר / ✕ buttons until nothing is left.
- **Postponement counter.** Each move is counted; from the third, it suggests breaking the task into a smaller first step.
- Overdue items stay at the top with היום / מחר buttons; nothing silently rolls over.

## Privacy

- Data lives in the browser's localStorage on that phone. There is no sync.
- Back up from Settings → "Save backup file" (JSON), and restore the same way. Clearing the browser's site data
  deletes everything.
- The page loads nothing from other sites (no fonts, no scripts, no analytics).
- Speech-to-text is done by the browser. In Chrome on Android that is a Google service, so type anything very
  sensitive. Typing never leaves the phone.

## Reminders

In the Android app, reminders, nags (one notification per nag, so they stack until you act), the morning plan
and the evening review are Android alarms: they ring with the app closed. Tapping בוצע on the notification
marks the task done and cancels the remaining nags.

In the web app, reminders, nags, the morning plan and the evening review pop up (voice + notification with בוצע / snooze buttons)
while the app is open or recently in the background. A web app cannot wake itself once the phone has closed it
without a push server, so for an alarm that must ring, open the task and tap "ליומן" to add it to the phone's
calendar with an alert.

## Run locally

    python -m http.server 8766 --directory assistant

The mic and install-to-home-screen need HTTPS (or localhost). Icons: `make-icons.ps1`.

To publish a change: bump `VERSION` in `sw.js`, commit, `git push`. Pages updates in a minute or two; an installed
app picks it up the next time it is opened online.
