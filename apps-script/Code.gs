/**
 * מייק (Mike) backend: a Google Apps Script web app that runs inside Ron's own Google account.
 *
 * It is the only thing that touches his Google data. Seder (the phone app) sends it requests with a shared
 * secret; it writes and reads Google Tasks, Google Calendar and a log spreadsheet in Drive. Nothing is sent
 * anywhere else.
 *
 * Where things go:
 *   task with a date        → Google Tasks, default list ("My Tasks"), due that day; an hour, if it has one, is kept
 *                             as a "⏰ 17:30" line in the task's notes (Google Tasks itself keeps only the day)
 *   task without a date     → Google Tasks, list "Inbox"
 *   task marked "calendar"  → a Calendar event instead (default calendar), tagged seder=<item id>. Nothing goes
 *                             into the calendar unless Ron asked for it, and a finished one is removed from it.
 *   the calendar itself     → read and sent to the app (about five months around today), so it shows inside Mike
 *   shopping item           → Google Tasks, list "Shopping"
 *   note                    → a row in the log
 *   everything that happens → a row in the log spreadsheet "Mike log" (Drive)
 *   Gmail, once a day       → old Promotions leave the inbox (archived, never deleted). Turning emails into
 *                             tasks is OFF since version 5 (script property GMAIL_TASKS = "on" brings it back)
 *   chat                    → questions wait in the script cache for Codex on Ron's PC, answers come back the
 *                             same way; nothing of it is stored
 *   Codex jobs              → a queue the PC runner takes from; what Codex makes goes to Drive, "Mike Codex"
 *
 * Setup (once): run setup() from the editor and approve. It creates the lists and the log, and prints the
 * shared secret to the execution log. Then Deploy → Web app, execute as me, access: anyone.
 */

const VERSION = 5;
const TZ = Session.getScriptTimeZone();
const LIST_TITLES = { inbox: 'Inbox', shopping: 'Shopping', removed: 'Mike removed' };
const LOG_TITLE = 'Mike log';
const DONE_MARK = '✓ ';
const EVENT_MINUTES = 30;
const EVENT_WINDOW_DAYS = { back: 3, ahead: 60 };
const KEEP_DONE_DAYS = 7;
const AGENDA_DAYS = { back: 35, ahead: 120, maxAsk: 70 };
const TIME_LINE = /^⏰ (\d{1,2}:\d{2})\s*$/;

const props = () => PropertiesService.getScriptProperties();

// ---------------------------------------------------------------- HTTP

function doGet() {
  return json({ ok: true, app: 'seder', v: VERSION });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    return json({ ok: false, error: 'bad-json' });
  }
  const secret = props().getProperty('SECRET');
  if (!secret || typeof req.secret !== 'string' || !safeEqual(req.secret, secret)) return json({ ok: false, error: 'unauthorized' });
  const fn = API[req.action];
  if (!fn) return json({ ok: false, error: 'unknown-action' });
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    return json(Object.assign({ ok: true }, fn(req.data || {})));
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------------------------------------------------------------- API

const API = {
  ping: () => ({ v: VERSION, tz: TZ }),

  /** Create or update one item. data: {item, ref?, v?}. Returns {ref}. Idempotent for the same item state. */
  put: (d) => ({ ref: putItem(d.item, d.ref || null, !(d.v >= 4)) }),

  /** Delete what a ref points at. data: {ref, text?} */
  remove: (d) => {
    removeRef(d.ref);
    if (d.text) log('seder', 'deleted', d.text, '');
    return {};
  },

  /** Several puts/removes in one call, in order. data: {ops:[{op:'put'|'remove', ...}]}. Returns {results}. */
  batch: (d) => ({
    results: (d.ops || []).map((o) => {
      try {
        if (o.op === 'put') return { ok: true, ref: putItem(o.item, o.ref || null, !(d.v >= 4)) };
        if (o.op === 'remove') { removeRef(o.ref); if (o.text) log('seder', 'deleted', o.text, ''); return { ok: true }; }
        return { ok: false, error: 'unknown-op' };
      } catch (err) {
        return { ok: false, error: String((err && err.message) || err) };
      }
    }),
  }),

  /** Everything Mike mirrors, plus the calendar around today for display. */
  sync: () => pull(),

  /** The calendar for another stretch of days (when paging far in the app). data: {from, to} as ISO. */
  agenda: (d) => {
    const from = new Date(d.from), to = new Date(Math.min(new Date(d.to).getTime(), from.getTime() + AGENDA_DAYS.maxAsk * 864e5));
    if (isNaN(from) || isNaN(to) || to <= from) throw new Error('bad range');
    return { agenda: agenda(from, to) };
  },

  /** Run the Gmail scan now. data: {dry?:true}. Returns counts only, never email text. */
  gmail: (d) => gmailScan(!!d.dry),

  /** Take the tasks that came from email out of Mike's lists (see autoClean). data: {dry?:true}. Counts only. */
  autoClean: (d) => autoClean(!!d.dry),

  /** Chat. The app asks; the PC (Codex) answers. data: {id, q, ctx?, hist?}. Returns {pc}. */
  chatAsk: (d) => chatAsk(d),

  /** Chat: answers for these question ids, and whether the PC is there. data: {ids?:[..]}. Returns {answers, pc}. */
  chatGet: (d) => chatGet(d),

  /** For the PC: "I am here", and the next question if there is one. Returns {job|null}. */
  chatTake: () => ({ job: chatTake() }),

  /** For the PC: the answer. data: {id, a?, error?} */
  chatDone: (d) => chatDone(d),

  /** Queue a task for Codex (one job per Seder item; queuing again starts over). data: {id, text, ask?, due?, ref?} */
  codexAdd: (d) => { codexPut(codexNew(d)); return {}; },

  /** Take a job off the queue. data: {id} */
  codexCancel: (d) => { props().deleteProperty(CODEX_PREFIX + d.id); return {}; },

  /** For the PC runner: the next job that is due within a day, marked as being worked on. Returns {job|null}. */
  codexTake: () => ({ job: codexTake() }),

  /** For the PC runner: the result. data: {id, summary?, error?, files?:[{name, mime, b64}]}. Returns {link}. */
  codexDone: (d) => ({ link: codexDone(d) }),

  /** Remove the open tasks the retired WhatsApp reader added. data: {dry?:true}. Returns counts only. */
  waUndo: (d) => waUndo(!!d.dry),

  /** Append a row to the log. data: {source, kind, text, status?} */
  log: (d) => {
    log(String(d.source || 'other'), String(d.kind || 'note'), String(d.text || ''), String(d.status || ''));
    return {};
  },
};

// ---------------------------------------------------------------- items

/**
 * item: {id, type:'task'|'shop'|'note', text, done, date:'YYYY-MM-DD'|null, at:ISO|null, cal?:true}
 * ref:  {k:'t', l:<listId>, id, tm?:1} | {k:'e', id} | {k:'n'} | null
 * legacy: the request came from an app older than version 4, where every task with an hour was a Calendar event.
 */
function putItem(item, ref, legacy) {
  if (!item || !item.text) throw new Error('missing item');
  // A finished thing leaves the calendar.
  if (item.done && ref && ref.k === 'e') {
    removeRef(ref);
    log('seder', 'done', item.text, '');
    return null;
  }
  const want = targetOf(item, legacy);
  if (item.done && want.k === 'e') return ref && ref.k === 't' ? putTask(item, ref.l, ref) : null;
  if (ref && !sameTarget(ref, want)) {
    try { removeRef(ref); } catch (err) { /* already gone */ }
    ref = null;
  }
  if (want.k === 'n') {
    if (!ref) log('seder', 'note', item.text, '');
    return { k: 'n' };
  }
  if (want.k === 'e') return putEvent(item, ref);
  return putTask(item, want.l, ref, !legacy);
}

function targetOf(item, legacy) {
  if (item.type === 'note') return { k: 'n' };
  if (item.type === 'shop') return { k: 't', l: listId('shopping') };
  if (legacy ? item.at : (item.cal && (item.at || item.date))) return { k: 'e' };
  if (item.date || item.at) return { k: 't', l: defaultListId() };
  return { k: 't', l: listId('inbox') };
}

function sameTarget(ref, want) {
  if (ref.k !== want.k) return false;
  if (ref.k !== 't') return true;
  return normList(ref.l) === normList(want.l);
}

function normList(id) {
  return id === '@default' ? defaultListId() : id;
}

/** withTime: keep the task's hour in its notes (the app sent this item knowing about hours). */
function putTask(item, list, ref, withTime) {
  const date = item.date || (item.at ? Utilities.formatDate(new Date(item.at), TZ, 'yyyy-MM-dd') : null);
  const time = withTime && item.at ? Utilities.formatDate(new Date(item.at), TZ, 'HH:mm') : null;
  const body = {
    title: item.text,
    due: date ? date + 'T00:00:00.000Z' : null,
    status: item.done ? 'completed' : 'needsAction',
  };
  if (!item.done) body.completed = null;
  if (ref) {
    try {
      if (withTime && (time || ref.tm)) {
        const cur = Tasks.Tasks.get(ref.l, ref.id), notes = notesWithTime(cur.notes, time);
        if (notes !== (cur.notes || '')) body.notes = notes;
      }
      Tasks.Tasks.patch(body, ref.l, ref.id);
      if (item.done) log('seder', 'done', item.text, '');
      return taskRef(ref.l, ref.id, time);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      // Deleted in Google meanwhile: create it again below.
    }
  }
  // The hour and the area go into the notes; later edits leave the rest of the notes alone (Ron may write there).
  const notes = [time ? '⏰ ' + time : '', item.cat ? '#' + item.cat : '', item.note || ''].filter(Boolean).join('\n');
  if (notes) body.notes = notes;
  const t = Tasks.Tasks.insert(body, list);
  log('seder', item.type === 'shop' ? 'shopping' : 'task', item.text, date || '');
  return taskRef(list, t.id, time);
}

function taskRef(list, id, time) {
  const ref = { k: 't', l: list, id: id };
  if (time) ref.tm = 1;
  return ref;
}

function notesWithTime(notes, time) {
  const rest = String(notes || '').split('\n').filter((l) => !TIME_LINE.test(l)).join('\n');
  return [time ? '⏰ ' + time : '', rest].filter(Boolean).join('\n');
}

function timeFromNotes(notes) {
  const hit = String(notes || '').split('\n').map((l) => TIME_LINE.exec(l)).filter(Boolean)[0];
  if (!hit) return null;
  const p = hit[1].split(':');
  return (p[0].length < 2 ? '0' : '') + p[0] + ':' + p[1];
}

/** A Calendar event Ron asked for: all day when it has only a date, otherwise EVENT_MINUTES long. Mike does the reminding. */
function putEvent(item, ref) {
  const cal = CalendarApp.getDefaultCalendar();
  const allDay = !item.at;
  const start = allDay ? ymdDate(item.date) : new Date(item.at);
  const end = allDay ? null : new Date(start.getTime() + EVENT_MINUTES * 60000);
  let ev = ref ? cal.getEventById(ref.id) : null;
  if (ev) {
    if (ev.getTitle() !== item.text) ev.setTitle(item.text);
    if (allDay) {
      if (!ev.isAllDayEvent() || Utilities.formatDate(ev.getAllDayStartDate(), TZ, 'yyyy-MM-dd') !== item.date) ev.setAllDayDate(start);
    } else if (ev.isAllDayEvent() || ev.getStartTime().getTime() !== start.getTime()) ev.setTime(start, end);
    return { k: 'e', id: ev.getId() };
  }
  ev = allDay ? cal.createAllDayEvent(item.text, start) : cal.createEvent(item.text, start, end);
  ev.setTag('seder', String(item.id || ''));
  ev.removeAllReminders();
  log('seder', 'event', item.text, allDay ? item.date : Utilities.formatDate(start, TZ, 'yyyy-MM-dd HH:mm'));
  return { k: 'e', id: ev.getId() };
}

function ymdDate(s) {
  const p = String(s).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function removeRef(ref) {
  if (!ref) return;
  if (ref.k === 't') {
    try { Tasks.Tasks.remove(ref.l, ref.id); } catch (err) { if (!isNotFound(err)) throw err; }
  } else if (ref.k === 'e') {
    const ev = CalendarApp.getDefaultCalendar().getEventById(ref.id);
    if (ev) ev.deleteEvent();
  }
}

function isNotFound(err) {
  const m = String((err && err.message) || err);
  return /not ?found|404|deleted/i.test(m);
}

// ---------------------------------------------------------------- pull

function pull() {
  const now = new Date();
  const doneSince = now.getTime() - KEEP_DONE_DAYS * 864e5;
  const lists = { tasks: defaultListId(), inbox: listId('inbox'), shopping: listId('shopping') };
  const tasks = [];
  Object.keys(lists).forEach((name) => {
    listAll(lists[name]).forEach((t) => {
      if (t.deleted || !t.title) return;
      const done = t.status === 'completed';
      if (done && (!t.completed || Date.parse(t.completed) < doneSince)) return;
      tasks.push({
        ref: taskRef(lists[name], t.id, timeFromNotes(t.notes)),
        list: name,
        text: t.title,
        date: t.due ? t.due.slice(0, 10) : null,
        time: timeFromNotes(t.notes),
        done: done,
        updated: t.updated || null,
        cat: catFromNotes(t.notes),
      });
    });
  });

  // Mike's own events: the ones Ron asked to have in the calendar. Finished ones from before version 4 ("✓ …") leave it.
  const cal = CalendarApp.getDefaultCalendar();
  const first = !props().getProperty('CLEAN4');
  const from = new Date(now.getTime() - (first ? 90 : EVENT_WINDOW_DAYS.back) * 864e5);
  const to = new Date(now.getTime() + EVENT_WINDOW_DAYS.ahead * 864e5);
  const events = [];
  cal.getEvents(from, to).forEach((ev) => {
    const sid = ev.getTag('seder');
    if (sid === null || sid === undefined) return;
    const title = ev.getTitle();
    if (title.indexOf(DONE_MARK) === 0) { ev.deleteEvent(); return; }
    const allDay = ev.isAllDayEvent();
    events.push({
      ref: { k: 'e', id: ev.getId() },
      sid: sid,
      text: title,
      at: ev.getStartTime().toISOString(),
      allDay: allDay,
      date: allDay ? Utilities.formatDate(ev.getAllDayStartDate(), TZ, 'yyyy-MM-dd') : null,
      done: false,
      updated: ev.getLastUpdated().toISOString(),
    });
  });
  if (first) props().setProperty('CLEAN4', '1');

  const dayStart = new Date(Utilities.formatDate(now, TZ, "yyyy-MM-dd'T'00:00:00") + offsetOf(now));
  const aFrom = new Date(dayStart.getTime() - AGENDA_DAYS.back * 864e5);
  const aTo = new Date(dayStart.getTime() + AGENDA_DAYS.ahead * 864e5);

  return {
    window: { from: new Date(now.getTime() - EVENT_WINDOW_DAYS.back * 864e5).toISOString(), to: to.toISOString() },
    tasks: tasks,
    events: events,
    agenda: agenda(aFrom, aTo),
    agendaWindow: { from: aFrom.toISOString(), to: aTo.toISOString() },
    codex: codexAll().map((j) => ({ id: j.id, state: j.state, link: j.link || null, summary: j.summary || null, error: j.error || null })),
  };
}

/** Ron's calendar between two moments, from every calendar he keeps ticked in Google Calendar. Mike's own events are left out (they are tasks in the app). */
function agenda(from, to) {
  const out = [];
  let cals = CalendarApp.getAllCalendars().filter((c) => c.isSelected() && !c.isHidden());
  if (!cals.length) cals = [CalendarApp.getDefaultCalendar()];
  const mainId = CalendarApp.getDefaultCalendar().getId();
  cals.forEach((c) => {
    const color = c.getColor(), main = c.getId() === mainId;
    let evs = [];
    try { evs = c.getEvents(from, to); } catch (err) { return; }
    evs.forEach((ev) => {
      if (main) {
        const sid = ev.getTag('seder');
        if (sid !== null && sid !== undefined) return;
      }
      const o = { text: ev.getTitle() || '', start: ev.getStartTime().toISOString(), end: ev.getEndTime().toISOString(), allDay: ev.isAllDayEvent(), c: color };
      const where = ev.getLocation();
      if (where) o.loc = String(where).slice(0, 60);
      out.push(o);
    });
  });
  out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return out;
}

function offsetOf(d) {
  const z = Utilities.formatDate(d, TZ, 'Z'); // e.g. +0200
  return z.slice(0, 3) + ':' + z.slice(3);
}

function catFromNotes(notes) {
  const m = /(?:^|\s)#([a-z]+)/.exec(notes || '');
  return m ? m[1] : null;
}

function listAll(list) {
  const out = [];
  let token = null;
  for (let page = 0; page < 10; page++) {
    const r = Tasks.Tasks.list(list, { showCompleted: true, showHidden: true, maxResults: 100, pageToken: token });
    (r.items || []).forEach((t) => out.push(t));
    token = r.nextPageToken;
    if (!token) break;
  }
  return out;
}

// ---------------------------------------------------------------- lists and log

function listId(name) {
  const key = 'LIST_' + name;
  const cached = props().getProperty(key);
  if (cached) return cached;
  const title = LIST_TITLES[name];
  const found = (Tasks.Tasklists.list({ maxResults: 100 }).items || []).filter((l) => l.title === title)[0];
  const id = found ? found.id : Tasks.Tasklists.insert({ title: title }).id;
  props().setProperty(key, id);
  return id;
}

function defaultListId() {
  const cached = props().getProperty('LIST_default');
  if (cached) return cached;
  const id = Tasks.Tasklists.get('@default').id;
  props().setProperty('LIST_default', id);
  return id;
}

function logSheet() {
  const id = props().getProperty('LOG_ID');
  if (id) {
    try { return SpreadsheetApp.openById(id).getSheets()[0]; } catch (err) { /* deleted: make a new one */ }
  }
  const ss = SpreadsheetApp.create(LOG_TITLE);
  const sh = ss.getSheets()[0];
  sh.appendRow(['When', 'Source', 'Kind', 'Text', 'Detail']);
  sh.setFrozenRows(1);
  props().setProperty('LOG_ID', ss.getId());
  return sh;
}

function log(source, kind, text, detail) {
  logSheet().appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), source, kind, text, detail || '']);
}

// ---------------------------------------------------------------- Gmail scan

/*
 * Once a day (and on request) Seder looks at recent mail and turns what needs Ron into Inbox tasks:
 *   - anything he starred (last 14 days)
 *   - a personal email in Primary from a real person, that he hasn't answered
 *   - a bill, appointment, deadline or pickup notice, even from an automated sender (Primary or Updates)
 * Promotions, Social and Forums are skipped, and so are receipts, threads he answered last, and mail he sent.
 * It reads only headers and Gmail's short preview (format "metadata"); it never deletes mail.
 * One task per email thread, ever: threads that made a task are remembered for 45 days.
 */

const GMAIL = { firstDays: 7, starDays: 14, keepDays: 45, keepMax: 300, max: 100, hour: 7, cleanDays: 3 };

const HE = (w, pre) => '(?<![\\u0590-\\u05FF])[' + (pre || 'הלבו') + ']?' + w + '(?![\\u0590-\\u05FF])';
const GMAIL_KW = [
  { cat: 'money', re: new RegExp('חשבון לתשלום|חשבונית|תשלום|' + HE('חוב') + '|יתרה|הוראת קבע|invoice|\\bbill\\b|payment (?:due|failed|declined)|amount due|overdue|past due|balance due', 'i') },
  { cat: null, re: new RegExp(HE('תור', 'הלו') + '|פגישה|זימון|appointment|reservation|your booking', 'i') },
  { cat: 'money', re: /מועד אחרון|פג תוקף|יפוג|חידוש|לחדש|נדרשת פעולה|expir(?:es|ing|ed)|renewal|renew\b|deadline|action required/i },
  { cat: 'errands', re: /ממתינה? לאיסוף|לאיסוף|ready for pick ?up|awaiting (?:pick ?up|collection)/i },
];
const GMAIL_PAID = new RegExp(HE('קבלה') + '|' + /תודה על (?:התשלום|הרכישה|הזמנתך)|התשלום (?:התקבל|בוצע)|שולם|receipt|payment (?:received|successful|confirmed)|thank you for your (?:order|payment|purchase)|order confirm/.source, 'i');
const GMAIL_ROBOT = /no-?reply|do-?not-?reply|notifications?@|notify@|alerts?@|mailer-daemon|bounce|newsletter|news@|info@|support@|updates?@|marketing@|hello@/i;

/** Trigger target. */
function gmailDaily() {
  // Turning emails into tasks is off (Ron found them noise). It runs only if the property GMAIL_TASKS is "on".
  if (props().getProperty('GMAIL_TASKS') === 'on') gmailScan(false);
  gmailClean();
}

/**
 * Takes every task the Gmail scan made out of Mike's lists, open or finished, and puts a copy in the Google Tasks
 * list "Mike removed" (which Mike never reads), so nothing is lost. A Gmail task is known by its 📧 title or the
 * mail link in its notes. Returns counts only.
 */
function autoClean(dry) {
  const isMail = (t) => /^\uD83D\uDCE7/.test(t.title || '') || /mail\.google\.com\/mail\//.test(t.notes || '');
  const out = { mailOpen: 0, mailDone: 0, otherOpen: 0, moved: 0, dry: dry };
  let bin = null;
  [defaultListId(), listId('inbox'), listId('shopping')].forEach((list) => {
    listAll(list).forEach((t) => {
      if (t.deleted || !t.title) return;
      const done = t.status === 'completed';
      if (!isMail(t)) { if (!done) out.otherOpen++; return; }
      out[done ? 'mailDone' : 'mailOpen']++;
      if (dry) return;
      bin = bin || listId('removed');
      const copy = { title: t.title, notes: t.notes || '', status: t.status };
      if (t.due) copy.due = t.due;
      Tasks.Tasks.insert(copy, bin);
      Tasks.Tasks.remove(list, t.id);
      out.moved++;
    });
  });
  if (!dry) log('gmail', 'cleanup', out.moved + ' email tasks moved to "' + LIST_TITLES.removed + '"', '');
  return out;
}

/** Old Promotions leave the inbox: archived (still in All Mail and searchable), never deleted. Returns the count. */
function gmailClean() {
  const ids = ((Gmail.Users.Messages.list('me', { q: 'in:inbox category:promotions older_than:' + GMAIL.cleanDays + 'd', maxResults: 500 }) || {}).messages || []).map((m) => m.id);
  if (ids.length) Gmail.Users.Messages.batchModify({ ids: ids, removeLabelIds: ['INBOX'] }, 'me');
  log('gmail', 'cleanup', ids.length + ' promotions archived', '');
  return ids.length;
}

/** dry: decide, but add nothing and remember nothing. Returns counts only. */
function gmailScan(dry) {
  const now = Date.now();
  const last = Number(props().getProperty('GMAIL_LAST')) || 0;
  const since = Math.floor((last ? last - 3600e3 : now - GMAIL.firstDays * 864e5) / 1000);
  const seen = JSON.parse(props().getProperty('GMAIL_SEEN') || '{}');
  const me = String(Gmail.Users.getProfile('me').emailAddress || '').toLowerCase();

  const ids = {};
  const queries = [
    'in:inbox -in:chats -category:promotions -category:social -category:forums after:' + since,
    'is:starred newer_than:' + GMAIL.starDays + 'd',
  ];
  queries.forEach((q) => {
    ((Gmail.Users.Threads.list('me', { q: q, maxResults: GMAIL.max }) || {}).threads || []).forEach((t) => { ids[t.id] = true; });
  });

  const out = { checked: 0, added: 0, starred: 0, personal: 0, notice: 0, skippedSeen: 0, dry: dry };
  Object.keys(ids).forEach((id) => {
    if (seen[id]) { out.skippedSeen++; return; }
    out.checked++;
    const th = Gmail.Users.Threads.get('me', id, { format: 'metadata', metadataHeaders: ['From', 'Subject', 'List-Unsubscribe', 'Precedence', 'Auto-Submitted'] });
    const c = gmailCandidate(gmailFacts(th, me));
    if (!c) return;
    out[c.why]++;
    if (dry) return;
    putTask({ type: 'task', text: c.text, cat: c.cat, date: c.date || null, note: 'https://mail.google.com/mail/u/' + me + '/#all/' + id }, listId('inbox'), null);
    seen[id] = Math.floor(now / 864e5);
    out.added++;
  });

  if (!dry) {
    const cut = Math.floor(now / 864e5) - GMAIL.keepDays;
    Object.keys(seen).forEach((k) => { if (seen[k] < cut) delete seen[k]; });
    Object.keys(seen).sort((a, b) => seen[b] - seen[a]).slice(GMAIL.keepMax).forEach((k) => { delete seen[k]; }); // a property holds 9 KB
    props().setProperty('GMAIL_SEEN', JSON.stringify(seen));
    props().setProperty('GMAIL_LAST', String(now));
    log('gmail', 'scan', out.checked + ' checked, ' + out.added + ' tasks', 'starred ' + out.starred + ', personal ' + out.personal + ', notices ' + out.notice);
  }
  return out;
}

/** The few facts the rules need, from a thread fetched with format "metadata". */
function gmailFacts(th, me) {
  const msgs = th.messages || [];
  const head = (m, name) => {
    const h = ((m.payload && m.payload.headers) || []).filter((x) => x.name.toLowerCase() === name.toLowerCase())[0];
    return h ? String(h.value || '') : '';
  };
  const mine = (m) => (m.labelIds || []).indexOf('SENT') >= 0 || addrOf(head(m, 'From')) === me;
  const lastMsg = msgs[msgs.length - 1] || {};
  const theirs = msgs.filter((m) => !mine(m));
  const m = theirs[theirs.length - 1] || lastMsg;
  const labels = {};
  msgs.forEach((x) => (x.labelIds || []).forEach((l) => { labels[l] = true; }));
  const from = head(m, 'From');
  return {
    fromName: nameOf(from),
    fromAddr: addrOf(from),
    subject: head(m, 'Subject'),
    snippet: decodeEntities(m.snippet || ''),
    starred: !!labels.STARRED,
    answered: mine(lastMsg),
    onlyMine: theirs.length === 0,
    bulk: !!head(m, 'List-Unsubscribe') || /bulk|list/i.test(head(m, 'Precedence')) || /auto-/i.test(head(m, 'Auto-Submitted')),
    category: ['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS', 'CATEGORY_UPDATES'].filter((l) => labels[l]).map((l) => l.slice(9).toLowerCase())[0] || 'primary',
  };
}

/** Pure rules: facts → {text, cat, why} or null. */
function gmailCandidate(f) {
  if (f.onlyMine) return null;
  const subject = (f.subject || '').replace(/^\s*((re|fwd?|הע|השב)\s*:\s*)+/i, '').trim() || '(ללא נושא)';
  const short = subject.length > 80 ? subject.slice(0, 79) + '…' : subject;
  const text = '📧 ' + (f.fromName || f.fromAddr || '?') + ': ' + short;
  // A notice must say what it is in its subject; the preview only helps pick the area.
  const kw = GMAIL_KW.filter((k) => k.re.test(subject))[0];
  const hay = subject + ' ' + (f.snippet || '');
  const area = kw || GMAIL_KW.filter((k) => k.re.test(hay))[0];
  const cat = area ? area.cat : null;
  if (f.starred) return { text: text, cat: cat, why: 'starred' };
  if (f.answered) return null;
  if (f.category === 'promotions' || f.category === 'social' || f.category === 'forums') return null;
  const robot = f.bulk || GMAIL_ROBOT.test(f.fromAddr || '');
  if (f.category === 'primary' && !robot) return { text: text, cat: cat, why: 'personal' };
  if (kw && !GMAIL_PAID.test(hay)) {
    // A bill or renewal with a date in it: remind 3 days before (or today, if that's sooner).
    const due = cat === 'money' ? gmailDue(hay, f.now || Date.now()) : null;
    if (!due) return { text: text, cat: cat, why: 'notice' };
    const when = Math.max(due - 3 * 864e5, f.now || Date.now());
    return { text: text + ' · ' + (/[\u0590-\u05FF]/.test(hay) ? 'עד ' : 'due ') + new Date(due).getDate() + '/' + (new Date(due).getMonth() + 1), cat: cat, why: 'notice', date: Utilities.formatDate(new Date(when), Session.getScriptTimeZone(), 'yyyy-MM-dd') };
  }
  return null;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11, 'ינואר': 0, 'פברואר': 1, 'מרץ': 2, 'מרס': 2, 'אפריל': 3, 'מאי': 4, 'יוני': 5, 'יולי': 6, 'אוגוסט': 7, 'ספטמבר': 8, 'אוקטובר': 9, 'נובמבר': 10, 'דצמבר': 11 };

/** The first date in the text that is today or later (within ~13 months): 15/01, 15.1.27, 15/01/2027, Jan 15, 15 January, 15 בינואר. Day first, as in Israel. Returns ms or null. */
function gmailDue(s, now) {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const found = [];
  const add = (d, m, y) => {
    if (m < 0 || m > 11 || d < 1 || d > 31) return;
    let yr = y == null ? today.getFullYear() : (y < 100 ? 2000 + y : y);
    let t = new Date(yr, m, d);
    if (t.getDate() !== d) return;
    if (y == null && t < today) { if (today - t < 90 * 864e5) return; t = new Date(yr + 1, m, d); } // just passed: not next year's
    if (t >= today && t - today < 400 * 864e5) found.push(+t);
  };
  let r; const num = /(?:^|[^\d])(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2}|\d{4}))?(?![\d\/.])/g;
  while ((r = num.exec(s))) add(+r[1], +r[2] - 1, r[3] ? +r[3] : null);
  const mon = Object.keys(MONTHS).join('|');
  const a = new RegExp('(\\d{1,2})\\s*(?:ב|of\\s+)?(' + mon + ')[a-z\\u0590-\\u05FF]*\\.?(?:\\s*,?\\s*(\\d{4}))?', 'gi');
  while ((r = a.exec(s))) add(+r[1], MONTHS[r[2].toLowerCase()], r[3] ? +r[3] : null);
  const b = new RegExp('(' + mon + ')[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?', 'gi');
  while ((r = b.exec(s))) add(+r[2], MONTHS[r[1].toLowerCase()], r[3] ? +r[3] : null);
  return found.length ? Math.min.apply(null, found) : null;
}

function addrOf(from) {
  const m = /<([^>]+)>/.exec(from || '');
  return (m ? m[1] : String(from || '')).trim().toLowerCase();
}

function nameOf(from) {
  const m = /^\s*"?([^"<]*?)"?\s*</.exec(from || '');
  const name = m ? m[1].trim() : '';
  return name || addrOf(from).split('@')[0];
}

function decodeEntities(s) {
  return s.replace(/&#(\d+);/g, (x, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function installGmailTrigger() {
  const has = ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'gmailDaily');
  if (!has) ScriptApp.newTrigger('gmailDaily').timeBased().atHour(GMAIL.hour).everyDays(1).inTimezone(TZ).create();
}

// ---------------------------------------------------------------- WhatsApp reader (retired)

/**
 * The PC's WhatsApp reader is gone. This removes the tasks it added that are still open.
 * It finds them in the log: each reader run wrote "N added" right after the N rows of what it added.
 * A task Ron already finished or reworded is left alone. Returns counts only.
 */
function waUndo(dry) {
  const rows = logSheet().getDataRange().getValues();
  const titles = { 'סדר: לחבר מחדש את קורא הוואטסאפ במחשב (link)': true };
  let runs = 0;
  rows.forEach((r, i) => {
    if (r[1] !== 'whatsapp' || r[2] !== 'run') return;
    runs++;
    let n = parseInt(r[3], 10) || 0;
    for (let k = i - 1; k > 0 && k >= i - n - 6 && n > 0; k--) {
      if (rows[k][1] === 'seder' && (rows[k][2] === 'task' || rows[k][2] === 'shopping')) { titles[String(rows[k][3])] = true; n--; }
    }
  });
  const out = { runs: runs, found: 0, removed: 0, dry: dry };
  [defaultListId(), listId('inbox'), listId('shopping')].forEach((list) => {
    listAll(list).forEach((t) => {
      if (t.deleted || t.status === 'completed' || !titles[t.title]) return;
      out.found++;
      if (dry) return;
      Tasks.Tasks.remove(list, t.id);
      out.removed++;
    });
  });
  if (!dry) log('whatsapp', 'undo', out.removed + ' tasks removed', '');
  return out;
}

// ---------------------------------------------------------------- chat

/*
 * Ron asks in the app; Codex on his PC answers, with his own ChatGPT account (seder-codex/chat.mjs).
 * Questions and answers pass through the script's cache only (they expire by themselves, nothing is stored).
 * The PC calls chatTake every few seconds; that call is also how the app knows the PC is on.
 */
const CHAT = { queue: 'chat_q', beat: 'chat_hb', ans: 'chat_a_', ttl: 21600, onlineMs: 40000, maxQ: 6, maxCtx: 14000 };
const chatCache = () => CacheService.getScriptCache();

function chatPc() {
  const seen = Number(chatCache().get(CHAT.beat)) || 0;
  return { online: Date.now() - seen < CHAT.onlineMs, seen: seen || null };
}

function chatQueue() {
  try { return JSON.parse(chatCache().get(CHAT.queue) || '[]'); } catch (err) { return []; }
}

function chatAsk(d) {
  const q = String(d.q || '').trim().slice(0, 2000);
  if (!d.id || !q) throw new Error('empty question');
  const hist = (Array.isArray(d.hist) ? d.hist : []).slice(-6).map((h) => ({ q: String(h.q || '').slice(0, 500), a: String(h.a || '').slice(0, 1200) }));
  const list = chatQueue().filter((j) => j.id !== d.id).slice(-(CHAT.maxQ - 1));
  list.push({ id: String(d.id), q: q, ctx: String(d.ctx || '').slice(0, CHAT.maxCtx), hist: hist, t: Date.now() });
  chatCache().put(CHAT.queue, JSON.stringify(list), CHAT.ttl);
  return { pc: chatPc() };
}

function chatGet(d) {
  const answers = {}, waiting = {};
  chatQueue().forEach((j) => { waiting[j.id] = true; });
  (Array.isArray(d.ids) ? d.ids : []).slice(0, 10).forEach((id) => {
    const a = chatCache().get(CHAT.ans + id);
    if (a) { try { answers[id] = JSON.parse(a); } catch (err) {} }
    else if (!waiting[id]) answers[id] = { state: 'gone' }; // not queued and no answer: it expired
  });
  return { answers: answers, pc: chatPc() };
}

function chatTake() {
  chatCache().put(CHAT.beat, String(Date.now()), 600);
  const list = chatQueue();
  if (!list.length) return null;
  const job = list.shift();
  chatCache().put(CHAT.queue, JSON.stringify(list), CHAT.ttl);
  chatCache().put(CHAT.ans + job.id, JSON.stringify({ state: 'working' }), CHAT.ttl);
  return job;
}

function chatDone(d) {
  if (!d.id) throw new Error('no id');
  const a = d.error ? { state: 'failed', error: String(d.error).slice(0, 300) } : { state: 'done', a: String(d.a || '').slice(0, 8000) };
  chatCache().put(CHAT.ans + d.id, JSON.stringify(a), CHAT.ttl);
  chatCache().put(CHAT.beat, String(Date.now()), 600);
  return {};
}

// ---------------------------------------------------------------- Codex jobs

/*
 * Seder can hand a task to Codex, which runs on Ron's PC with his own ChatGPT account (seder-codex runner).
 * Each job lives in its own script property (a property holds at most 9 KB). States: queued → working → ready | failed.
 * What Codex makes is saved in Drive under "Mike Codex/<date> <task>", created by this script (drive.file scope:
 * it can only see files it made itself).
 */

const CODEX_PREFIX = 'CJ_';
const CODEX = { leadDays: 1, staleMin: 60, keepDays: 14 };

function codexNew(d) {
  if (!d || !d.id || !d.text) throw new Error('missing job');
  return {
    id: String(d.id).slice(0, 40), text: String(d.text).slice(0, 300), ask: String(d.ask || '').slice(0, 3000),
    due: d.due ? String(d.due).slice(0, 10) : null, ref: d.ref && d.ref.k === 't' ? { k: 't', l: d.ref.l, id: d.ref.id } : null,
    state: 'queued', at: Date.now(),
  };
}

function codexPut(j) {
  props().setProperty(CODEX_PREFIX + j.id, JSON.stringify(j));
}

function codexAll() {
  const all = props().getProperties(), out = [], cut = Date.now() - CODEX.keepDays * 864e5;
  Object.keys(all).forEach((k) => {
    if (k.indexOf(CODEX_PREFIX) !== 0) return;
    let j; try { j = JSON.parse(all[k]); } catch (err) { props().deleteProperty(k); return; }
    if ((j.state === 'ready' || j.state === 'failed') && j.at < cut) { props().deleteProperty(k); return; }
    out.push(j);
  });
  return out.sort((a, b) => a.at - b.at);
}

function codexTake() {
  const now = Date.now();
  const soon = Utilities.formatDate(new Date(now + CODEX.leadDays * 864e5), TZ, 'yyyy-MM-dd');
  const j = codexAll().filter((x) => (x.state === 'queued' || (x.state === 'working' && now - x.at > CODEX.staleMin * 60000)) && (!x.due || x.due <= soon))[0];
  if (!j) return null;
  j.state = 'working'; j.at = now;
  codexPut(j);
  return j;
}

function codexDone(d) {
  const raw = props().getProperty(CODEX_PREFIX + d.id);
  if (!raw) throw new Error('no such job');
  const j = JSON.parse(raw);
  const files = (d.files || []).filter((f) => f && f.name && f.b64);
  let link = null;
  if (files.length) {
    const day = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    const folder = Drive.Files.create({ name: day + ' ' + j.text.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 60), mimeType: 'application/vnd.google-apps.folder', parents: [codexRoot()] });
    files.slice(0, 20).forEach((f) => {
      const blob = Utilities.newBlob(Utilities.base64Decode(f.b64), f.mime || 'application/octet-stream', String(f.name).slice(0, 120));
      Drive.Files.create({ name: blob.getName(), parents: [folder.id] }, blob);
    });
    link = 'https://drive.google.com/drive/folders/' + folder.id;
  }
  j.state = d.error ? 'failed' : 'ready';
  j.error = d.error ? String(d.error).slice(0, 300) : null;
  j.summary = d.summary ? String(d.summary).slice(0, 600) : null;
  j.link = link;
  j.at = Date.now();
  codexPut(j);
  if (j.ref && !d.error) {
    try {
      const t = Tasks.Tasks.get(j.ref.l, j.ref.id);
      Tasks.Tasks.patch({ notes: [t.notes || '', '🤖 Codex: ' + (link || j.summary || 'ready')].filter(Boolean).join('\n') }, j.ref.l, j.ref.id);
    } catch (err) { /* task gone: the job still shows in Seder */ }
  }
  log('codex', j.state, j.text, link || j.error || '');
  return link;
}

function codexRoot() {
  const id = props().getProperty('CODEX_FOLDER');
  if (id) {
    try { if (!Drive.Files.get(id, { fields: 'id,trashed' }).trashed) return id; } catch (err) { /* deleted: make a new one */ }
  }
  const f = Drive.Files.create({ name: 'Mike Codex', mimeType: 'application/vnd.google-apps.folder' });
  props().setProperty('CODEX_FOLDER', f.id);
  return f.id;
}

// ---------------------------------------------------------------- setup

/** Run once from the editor. Creates the lists and the log, and makes the shared secret. */
function setup() {
  if (!props().getProperty('SECRET')) props().setProperty('SECRET', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  listId('inbox');
  listId('shopping');
  defaultListId();
  logSheet();
  CalendarApp.getDefaultCalendar();
  installGmailTrigger();
  Logger.log('Gmail check: ' + JSON.stringify(gmailScan(true)));
  Logger.log('Mike is set up. Log: ' + SpreadsheetApp.openById(props().getProperty('LOG_ID')).getUrl());
}

/** Prints the shared secret (for connecting Mike). */
function showSecret() {
  Logger.log(props().getProperty('SECRET'));
}

/** Makes a new secret: every connected phone must be connected again. */
function rotateSecret() {
  props().deleteProperty('SECRET');
  setup();
  showSecret();
}
