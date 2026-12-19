/**
 * סדר (Seder) backend: a Google Apps Script web app that runs inside Ron's own Google account.
 *
 * It is the only thing that touches his Google data. Seder (the phone app) sends it requests with a shared
 * secret; it writes and reads Google Tasks, Google Calendar and a log spreadsheet in Drive. Nothing is sent
 * anywhere else.
 *
 * Where things go:
 *   task with a time        → Calendar event (default calendar), tagged seder=<item id>
 *   task with a date only   → Google Tasks, default list ("My Tasks"), due that day
 *   task without a date     → Google Tasks, list "Inbox"
 *   shopping item           → Google Tasks, list "Shopping"
 *   note                    → a row in the log
 *   everything that happens → a row in the log spreadsheet "Seder log" (Drive)
 *
 * Setup (once): run setup() from the editor and approve. It creates the lists and the log, and prints the
 * shared secret to the execution log. Then Deploy → Web app, execute as me, access: anyone.
 */

const VERSION = 1;
const TZ = Session.getScriptTimeZone();
const LIST_TITLES = { inbox: 'Inbox', shopping: 'Shopping' };
const LOG_TITLE = 'Seder log';
const DONE_MARK = '✓ ';
const EVENT_MINUTES = 30;
const EVENT_WINDOW_DAYS = { back: 3, ahead: 60 };
const KEEP_DONE_DAYS = 7;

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

  /** Create or update one item. data: {item, ref?}. Returns {ref}. Idempotent for the same item state. */
  put: (d) => ({ ref: putItem(d.item, d.ref || null) }),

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
        if (o.op === 'put') return { ok: true, ref: putItem(o.item, o.ref || null) };
        if (o.op === 'remove') { removeRef(o.ref); if (o.text) log('seder', 'deleted', o.text, ''); return { ok: true }; }
        return { ok: false, error: 'unknown-op' };
      } catch (err) {
        return { ok: false, error: String((err && err.message) || err) };
      }
    }),
  }),

  /** Everything Seder mirrors, plus today's and tomorrow's calendar for display. */
  sync: () => pull(),

  /** Append a row to the log. data: {source, kind, text, status?} */
  log: (d) => {
    log(String(d.source || 'other'), String(d.kind || 'note'), String(d.text || ''), String(d.status || ''));
    return {};
  },
};

// ---------------------------------------------------------------- items

/**
 * item: {id, type:'task'|'shop'|'note', text, done, date:'YYYY-MM-DD'|null, at:ISO|null}
 * ref:  {k:'t', l:<listId>, id} | {k:'e', id} | {k:'n'}
 */
function putItem(item, ref) {
  if (!item || !item.text) throw new Error('missing item');
  const want = targetOf(item);
  if (ref && !sameTarget(ref, want)) {
    try { removeRef(ref); } catch (err) { /* already gone */ }
    ref = null;
  }
  if (want.k === 'n') {
    if (!ref) log('seder', 'note', item.text, '');
    return { k: 'n' };
  }
  if (want.k === 'e') return putEvent(item, ref);
  return putTask(item, want.l, ref);
}

function targetOf(item) {
  if (item.type === 'note') return { k: 'n' };
  if (item.type === 'shop') return { k: 't', l: listId('shopping') };
  if (item.at) return { k: 'e' };
  if (item.date) return { k: 't', l: defaultListId() };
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

function putTask(item, list, ref) {
  const body = {
    title: item.text,
    due: item.date ? item.date + 'T00:00:00.000Z' : null,
    status: item.done ? 'completed' : 'needsAction',
  };
  if (!item.done) body.completed = null;
  if (ref) {
    try {
      Tasks.Tasks.patch(body, ref.l, ref.id);
      if (item.done) log('seder', 'done', item.text, '');
      return { k: 't', l: ref.l, id: ref.id };
    } catch (err) {
      if (!isNotFound(err)) throw err;
      // Deleted in Google meanwhile: create it again below.
    }
  }
  // The area goes into the notes once, as #tag; later edits leave the notes alone (Ron may write there).
  if (item.cat) body.notes = '#' + item.cat;
  const t = Tasks.Tasks.insert(body, list);
  log('seder', item.type === 'shop' ? 'shopping' : 'task', item.text, item.date || '');
  return { k: 't', l: list, id: t.id };
}

function putEvent(item, ref) {
  const cal = CalendarApp.getDefaultCalendar();
  const start = new Date(item.at);
  const end = new Date(start.getTime() + EVENT_MINUTES * 60000);
  const title = (item.done ? DONE_MARK : '') + item.text;
  let ev = ref ? cal.getEventById(ref.id) : null;
  if (ev) {
    if (ev.getTitle() !== title) ev.setTitle(title);
    if (ev.getStartTime().getTime() !== start.getTime()) ev.setTime(start, end);
    if (item.done && ref.done !== true) log('seder', 'done', item.text, '');
    return { k: 'e', id: ev.getId(), done: !!item.done };
  }
  ev = cal.createEvent(title, start, end);
  ev.setTag('seder', String(item.id || ''));
  ev.removeAllReminders();
  ev.addPopupReminder(0);
  log('seder', 'event', item.text, Utilities.formatDate(start, TZ, 'yyyy-MM-dd HH:mm'));
  return { k: 'e', id: ev.getId(), done: !!item.done };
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
        ref: { k: 't', l: lists[name], id: t.id },
        list: name,
        text: t.title,
        date: t.due ? t.due.slice(0, 10) : null,
        done: done,
        updated: t.updated || null,
        cat: catFromNotes(t.notes),
      });
    });
  });

  const cal = CalendarApp.getDefaultCalendar();
  const from = new Date(now.getTime() - EVENT_WINDOW_DAYS.back * 864e5);
  const to = new Date(now.getTime() + EVENT_WINDOW_DAYS.ahead * 864e5);
  const events = [];
  cal.getEvents(from, to).forEach((ev) => {
    const sid = ev.getTag('seder');
    if (sid === null || sid === undefined) return;
    const title = ev.getTitle();
    const done = title.indexOf(DONE_MARK) === 0;
    events.push({
      ref: { k: 'e', id: ev.getId(), done: done },
      sid: sid,
      text: done ? title.slice(DONE_MARK.length) : title,
      at: ev.getStartTime().toISOString(),
      done: done,
      updated: ev.getLastUpdated().toISOString(),
    });
  });

  const dayStart = new Date(Utilities.formatDate(now, TZ, "yyyy-MM-dd'T'00:00:00") + offsetOf(now));
  const dayEnd = new Date(dayStart.getTime() + 2 * 864e5);
  const agenda = cal.getEvents(dayStart, dayEnd).map((ev) => ({
    text: ev.getTitle(),
    start: ev.getStartTime().toISOString(),
    end: ev.getEndTime().toISOString(),
    allDay: ev.isAllDayEvent(),
    seder: ev.getTag('seder') !== null && ev.getTag('seder') !== undefined,
  }));

  return {
    window: { from: from.toISOString(), to: to.toISOString() },
    tasks: tasks,
    events: events,
    agenda: agenda,
  };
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

// ---------------------------------------------------------------- setup

/** Run once from the editor. Creates the lists and the log, and makes the shared secret. */
function setup() {
  if (!props().getProperty('SECRET')) props().setProperty('SECRET', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  listId('inbox');
  listId('shopping');
  defaultListId();
  logSheet();
  CalendarApp.getDefaultCalendar();
  Logger.log('Seder is set up. Log: ' + SpreadsheetApp.openById(props().getProperty('LOG_ID')).getUrl());
}

/** Prints the shared secret (for connecting Seder). */
function showSecret() {
  Logger.log(props().getProperty('SECRET'));
}

/** Makes a new secret: every connected phone must be connected again. */
function rotateSecret() {
  props().deleteProperty('SECRET');
  setup();
  showSecret();
}
