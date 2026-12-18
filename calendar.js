/* Nested Folders: upcoming meetings from Google Calendar.
 *
 * Turned on in the settings ("Show upcoming meetings from Google Calendar"),
 * which also asks Firefox for access to calendar.google.com. Then:
 *
 *   - calendar-content.js runs in every Google Calendar tab and passes on each
 *     reminder Calendar shows: title, text, start time and event ID.
 *   - This file works out the meeting's end time and its Zoom or Google Meet
 *     link from the reminder's text, and sends the list to the sidebar
 *     (experiment/parent.js draws it under the pinned tabs) until it ends.
 *   - Pinned Calendar tabs are kept loaded: Firefox is told never to unload
 *     them, and one that gets unloaded anyway is loaded again in the
 *     background. If a Calendar tab stops checking in, or Google signs you
 *     out, the sidebar says reminders are paused.
 *
 * Nothing leaves Firefox. Meetings are kept in storage.local until they end,
 * so a restart doesn't lose them.
 */
"use strict";

const CALENDAR_ORIGIN = "https://calendar.google.com/*";
const CALENDAR_SCRIPT = "calendar-content.js";
const CALENDAR_APP_RE = /^https:\/\/calendar\.google\.com\/calendar\//;
const SIGN_IN_RE = /^https:\/\/accounts\.google\.com\//;

const SHOW_BEFORE_MS = 15 * 60 * 1000; // a far-off reminder shows from 15 minutes before
const EARLY_REMINDER_MS = 60 * 60 * 1000; // ...unless it came at most an hour ahead
const DEFAULT_LENGTH_MS = 30 * 60 * 1000; // when the end time can't be read
const CHECK_IN_MS = 150 * 1000; // a Calendar tab that's quiet this long is paused
const TICK_MS = 30 * 1000;

const calendar = {
  on: false,
  script: null, // the registered content script
  meetings: new Map(), // id -> meeting
  checkIns: new Map(), // tabId -> { at, app, notifications }
  firstSeen: new Map(), // tabId -> when a Calendar tab was first noticed
  held: new Set(), // tabs we told Firefox never to unload
  timer: null,
  status: "",
};

/* ---- Reading a reminder --------------------------------------------------- */

// Time-of-day words in the reminder's first line: "10:15pm – 10:30pm",
// "10:15 – 10:30 AM", "22:15 – 22:30".
const TIME_RE = /(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s?m\b\.?|(\d{1,2})[:.](\d{2})/gi;

// The end of a meeting that starts at `start`, from the reminder's time range.
function parseEnd(line, start) {
  const times = [];
  for (const m of String(line).matchAll(TIME_RE)) {
    if (m[1] !== undefined) {
      times.push({ h: Number(m[1]), min: Number(m[2] || 0), half: m[3].toLowerCase() });
    } else {
      times.push({ h: Number(m[4]), min: Number(m[5]), half: "" });
    }
  }
  if (times.length < 2) {
    return 0;
  }
  const last = times[times.length - 1];
  const halves = last.half ? [last.half] : ["", "a", "p"];
  let best = 0;
  for (const half of halves) {
    let h = last.h % (half ? 12 : 24);
    if (half === "p") {
      h += 12;
    }
    if (h > 23 || last.min > 59) {
      continue;
    }
    const end = new Date(start);
    end.setHours(h, last.min, 0, 0);
    if (end.getTime() <= start) {
      end.setDate(end.getDate() + 1);
    }
    const t = end.getTime();
    if (t - start <= 24 * 60 * 60 * 1000 && (!best || t < best)) {
      best = t;
    }
  }
  return best;
}

// The meeting's link: Zoom first, then Google Meet.
function findJoin(text) {
  const clean = url => url.replace(/[).,;:!?'"\]>]+$/, "");
  const zoom = String(text).match(/https:\/\/(?:[\w-]+\.)*zoom\.us\/[^\s<>"']+/i);
  if (zoom) {
    return { kind: "zoom", url: clean(zoom[0]) };
  }
  const meet = String(text).match(/(?:https:\/\/)?meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\b/i);
  if (meet) {
    const url = meet[0].startsWith("http") ? meet[0] : "https://" + meet[0];
    return { kind: "meet", url };
  }
  return null;
}

function addMeeting(reminder) {
  const now = Date.now();
  const start = reminder.start > 0 ? reminder.start : now;
  const firstLine = reminder.body.split("\n")[0];
  const end = parseEnd(firstLine, start) || start + DEFAULT_LENGTH_MS;
  if (end <= now) {
    return;
  }
  const id = reminder.tag || `${reminder.title}@${start}`;
  const before = calendar.meetings.get(id);
  calendar.meetings.set(id, {
    id,
    title: reminder.title.slice(0, 200) || "Meeting",
    start,
    end,
    join: findJoin(reminder.body),
    session: reminder.session,
    // Keep the first reminder's time, so a second reminder doesn't hide it.
    remindedAt: before ? before.remindedAt : now,
  });
  saveMeetings();
  pushMeetings();
}

/* ---- What the sidebar shows ------------------------------------------------ */

function visibleMeetings(now = Date.now()) {
  return [...calendar.meetings.values()]
    .filter(
      m =>
        now < m.end &&
        (m.start - now <= SHOW_BEFORE_MS || m.start - m.remindedAt <= EARLY_REMINDER_MS)
    )
    .sort((a, b) => a.start - b.start)
    .map(({ id, title, start, end, join, session }) => ({
      id,
      title,
      start,
      end,
      joinKind: join ? join.kind : "",
      joinUrl: join ? join.url : "",
      session,
    }));
}

async function pushMeetings() {
  try {
    await browser.nestedFolders.setMeetings(calendar.on ? visibleMeetings() : [], calendar.status);
  } catch (e) {
    console.error("Nested Folders:", e);
  }
}

function pruneMeetings() {
  const now = Date.now();
  let changed = false;
  for (const [id, m] of calendar.meetings) {
    if (now >= m.end) {
      calendar.meetings.delete(id);
      changed = true;
    }
  }
  if (changed) {
    saveMeetings();
  }
}

function saveMeetings() {
  browser.storage.local
    .set({ calendarMeetings: [...calendar.meetings.values()] })
    .catch(() => {});
}

/* ---- Is Calendar still able to remind you? -------------------------------- */

async function calendarTabs() {
  const tabs = await browser.tabs.query({});
  return {
    app: tabs.filter(t => CALENDAR_APP_RE.test(t.url || "")),
    signIn: tabs.find(
      t =>
        SIGN_IN_RE.test(t.url || "") &&
        decodeURIComponent(t.url).includes("calendar.google.com")
    ),
  };
}

async function updateStatus() {
  let status = "";
  if (calendar.on) {
    const now = Date.now();
    const { app, signIn } = await calendarTabs();
    for (const t of app) {
      if (!calendar.firstSeen.has(t.id)) {
        calendar.firstSeen.set(t.id, now);
      }
    }
    const fresh = t => (calendar.checkIns.get(t.id)?.at || 0) > now - CHECK_IN_MS;
    const settling = t => !t.discarded && now - calendar.firstSeen.get(t.id) < CHECK_IN_MS;
    if (app.some(fresh)) {
      status = "ok";
    } else if (signIn) {
      status = "signed-out";
    } else if (app.length && !app.some(settling)) {
      status = "paused";
    } else if (app.length) {
      status = "starting";
    }
    // Saying nothing when no Calendar tab is open: that's a choice, not a fault.
  }
  const changed = status !== calendar.status;
  calendar.status = status;
  await browser.storage.local
    .set({
      calendarStatus: {
        status,
        at: Date.now(),
        lastReminder: Math.max(0, ...[...calendar.meetings.values()].map(m => m.remindedAt)),
      },
    })
    .catch(() => {});
  return changed;
}

/* ---- Keeping pinned Calendar tabs loaded ------------------------------------ */

async function keepCalendarLoaded() {
  const pinned = calendar.on
    ? (await browser.tabs.query({ pinned: true })).filter(t => CALENDAR_APP_RE.test(t.url || ""))
    : [];
  const ids = new Set(pinned.map(t => t.id));
  for (const t of pinned) {
    if (t.autoDiscardable !== false) {
      await browser.tabs.update(t.id, { autoDiscardable: false }).catch(() => {});
    }
    calendar.held.add(t.id);
    if (t.discarded) {
      // Load it again in the background, without switching to it.
      await browser.tabs.reload(t.id).catch(() => {});
    }
  }
  // Tabs that are no longer pinned Calendar tabs go back to normal.
  for (const id of [...calendar.held]) {
    if (!ids.has(id)) {
      calendar.held.delete(id);
      browser.tabs.update(id, { autoDiscardable: true }).catch(() => {});
    }
  }
}

/* ---- Turning it on and off ---------------------------------------------------- */

async function wantCalendar() {
  const { options = {} } = await browser.storage.local.get("options");
  return (
    !!options.calendarMeetings &&
    (await browser.permissions.contains({ origins: [CALENDAR_ORIGIN] }))
  );
}

async function tick() {
  pruneMeetings();
  await keepCalendarLoaded();
  await updateStatus();
  await pushMeetings();
}

async function syncCalendar() {
  const want = await wantCalendar();
  if (want === calendar.on) {
    return;
  }
  calendar.on = want;
  if (want) {
    const { calendarMeetings = [] } = await browser.storage.local.get("calendarMeetings");
    calendar.meetings = new Map(calendarMeetings.map(m => [m.id, m]));
    calendar.script = await browser.contentScripts.register({
      matches: [CALENDAR_ORIGIN],
      js: [{ file: CALENDAR_SCRIPT }],
      runAt: "document_start",
    });
    // Calendar tabs that are already open get it too, without a reload.
    for (const tab of await browser.tabs.query({ url: CALENDAR_ORIGIN })) {
      if (!tab.discarded) {
        browser.tabs.executeScript(tab.id, { file: CALENDAR_SCRIPT }).catch(() => {});
      }
    }
    calendar.timer = setInterval(() => tick().catch(e => console.error("Nested Folders:", e)), TICK_MS);
  } else {
    clearInterval(calendar.timer);
    calendar.timer = null;
    await calendar.script?.unregister().catch(() => {});
    calendar.script = null;
    calendar.meetings.clear();
    calendar.checkIns.clear();
    calendar.firstSeen.clear();
    await browser.storage.local.remove("calendarMeetings");
  }
  await tick();
}

browser.runtime.onMessage.addListener((message, sender) => {
  const type = message?.type;
  if (type !== "calendar-reminder" && type !== "calendar-alive") {
    return undefined;
  }
  if (!calendar.on || !sender.tab || !/^https:\/\/calendar\.google\.com\//.test(sender.url || "")) {
    return undefined;
  }
  const wasQuiet = calendar.status !== "ok";
  calendar.checkIns.set(sender.tab.id, {
    at: Date.now(),
    app: type === "calendar-reminder" || !!message.app,
    notifications: message.notifications || "",
  });
  if (type === "calendar-reminder") {
    addMeeting({
      title: String(message.title || ""),
      body: String(message.body || ""),
      tag: String(message.tag || ""),
      start: Number(message.start) || 0,
      session: Number(message.session) || 0,
    });
  }
  if (wasQuiet) {
    updateStatus().then(changed => changed && pushMeetings());
  }
  return undefined;
});

browser.tabs.onUpdated.addListener(
  (tabId, change, tab) => {
    if (!calendar.on) {
      return;
    }
    if (change.discarded || "pinned" in change || change.url) {
      tick().catch(() => {});
    }
  },
  { properties: ["discarded", "pinned", "url"] }
);

browser.tabs.onRemoved.addListener(tabId => {
  calendar.checkIns.delete(tabId);
  calendar.firstSeen.delete(tabId);
  calendar.held.delete(tabId);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.options) {
    syncCalendar().catch(e => console.error("Nested Folders:", e));
  }
});

browser.permissions.onRemoved.addListener(() => {
  syncCalendar().catch(e => console.error("Nested Folders:", e));
});

// Called once at startup by background.js.
async function startCalendar() {
  await syncCalendar();
}
