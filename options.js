"use strict";

const list = document.getElementById("folders");
const template = document.getElementById("folder-template");
let folders = [];
let status = {};
let saveTimer;

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => browser.storage.local.set({ liveFolders: folders }), 600);
}

function timeAgo(ms) {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 1) return "just now";
  if (minutes === 1) return "1 minute ago";
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
}

function renderStatus(section, folder) {
  const el = section.querySelector(".status");
  const s = status[folder.id];
  el.className = "status";
  el.textContent = "";
  if (!s?.lastFetched) {
    el.textContent = "Not refreshed yet.";
    return;
  }
  const jira = folder.source === "jira";
  if (s.lastError) {
    el.classList.add("error");
    el.append(`${s.lastError} `);
    const host = jira && jiraSiteHost(folder.site);
    if (s.errorCode === "signed-out" && (!jira || host)) {
      const a = document.createElement("a");
      a.href = jira ? `https://${host}/` : "https://github.com/login";
      a.target = "_blank";
      a.textContent = jira ? "Sign in to Jira" : "Sign in to GitHub";
      el.append(a);
    }
    el.append(` Tried ${timeAgo(s.lastFetched)}.`);
    return;
  }
  el.classList.add("ok");
  const n = s.count ?? 0;
  const noun = jira ? "issue" : "pull request";
  el.textContent = `${n} ${noun}${n === 1 ? "" : "s"} · updated ${timeAgo(s.lastFetched)}`;
}

// The host of a typed Jira site (as live.js reads it), for the sign-in link.
function jiraSiteHost(site) {
  let text = String(site || "").trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && !url.port && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ? url.hostname.toLowerCase() : null;
  } catch (e) {
    return null;
  }
}

const CHECKBOXES = ["reviewRequested", "authorMe", "assignedMe", "includeDrafts", "assignee", "reporter", "watcher", "openSprints"];

function render() {
  list.textContent = "";
  for (const folder of folders) {
    const section = template.content.firstElementChild.cloneNode(true);
    const field = name => section.querySelector(`[name="${name}"]`);

    const source = folder.source === "jira" ? "jira" : "github";
    for (const el of section.querySelectorAll("[data-for]")) el.hidden = el.dataset.for !== source;
    section.querySelector(".source-label").textContent = source === "jira" ? "Jira" : "GitHub";
    field("path").placeholder = source === "jira" ? "Jira / My Issues" : "GitHub / Pull Requests";
    section.querySelector(".path-example").textContent = source === "jira" ? "Jira / Bugs" : "GitHub / Reviews";

    field("path").value = folder.path;
    field("color").value = folder.color || "grey";
    for (const key of CHECKBOXES) {
      field(key).checked = !!folder[key];
    }
    field("excludeRepos").value = (folder.excludeRepos || []).join("\n");
    field("extraQuery").value = folder.extraQuery || "";
    field("site").value = folder.site || "";
    field("jql").value = folder.jql || "";
    field("intervalMinutes").value = String(folder.intervalMinutes || 30);

    // The Jira site is saved when you finish typing it (leave the box or
    // press Return), so half-typed addresses aren't tried.
    field("site").addEventListener("change", event => {
      folder.site = event.target.value.trim();
      save();
    });
    field("site").addEventListener("keydown", event => {
      if (event.key === "Enter") event.target.blur();
    });

    section.addEventListener("input", event => {
      const t = event.target;
      if (!t.name || t.name === "site") return;
      if (t.type === "checkbox") folder[t.name] = t.checked;
      else if (t.name === "excludeRepos") folder.excludeRepos = t.value.split("\n").map(s => s.trim()).filter(Boolean);
      else if (t.name === "intervalMinutes") folder.intervalMinutes = Number(t.value);
      else folder[t.name] = t.name === "path" ? t.value.trim() : t.value;
      save();
    });

    section.querySelector(".refresh").addEventListener("click", async event => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = "Refreshing…";
      clearTimeout(saveTimer);
      await browser.storage.local.set({ liveFolders: folders });
      status = await browser.runtime.sendMessage({ type: "live-refresh", id: folder.id });
      button.disabled = false;
      button.textContent = "Refresh now";
      renderStatus(section, folder);
    });

    section.querySelector(".remove").addEventListener("click", () => {
      folders = folders.filter(f => f !== folder);
      browser.storage.local.set({ liveFolders: folders });
      render();
    });

    renderStatus(section, folder);
    list.append(section);
  }
}

document.getElementById("add-buttons").addEventListener("click", async event => {
  const button = event.target.closest("button[data-source]");
  if (!button) return;
  const folder = await browser.runtime.sendMessage({ type: "live-new-folder", source: button.dataset.source });
  let name = folder.path;
  for (let i = 2; folders.some(f => f.path === name); i++) name = `${folder.path} ${i}`;
  folder.path = name;
  folders.push(folder);
  browser.storage.local.set({ liveFolders: folders });
  render();
  // A Jira folder needs its site first.
  const card = list.lastElementChild;
  if (folder.source === "jira") card?.querySelector('[name="site"]')?.focus();
  card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
});

browser.runtime.onMessage.addListener(async message => {
  if (message?.type !== "live-status") return;
  status = await browser.runtime.sendMessage({ type: "live-get-status" });
  const sections = list.querySelectorAll(".folder");
  folders.forEach((f, i) => sections[i] && renderStatus(sections[i], f));
});

(async () => {
  const s = await browser.storage.local.get("liveFolders");
  folders = s.liveFolders || [];
  renderIconFolders(); // now it knows which folders are live
  status = await browser.runtime.sendMessage({ type: "live-get-status" });
  render();
})();

/* ---- Updates ------------------------------------------------------------ */

const autoUpdate = document.getElementById("auto-update");
const updateSource = document.getElementById("update-source");
const updateStatusEl = document.getElementById("update-status");
const version = browser.runtime.getManifest().version;

function describeUpdate({ updateStatus: u, lastUpdate, autoUpdate: on = true }) {
  updateStatusEl.className = "status";
  updateSource.textContent = u?.path ? `Watching ${u.path}` : "";
  const recent = lastUpdate && lastUpdate.to === version && Date.now() - lastUpdate.at < 86400000;
  const now = `Running ${version}.`;
  if (!u) {
    updateStatusEl.textContent = on ? `${now} Not checked yet.` : now;
    return;
  }
  const when = timeAgo(u.checkedAt);
  const lines = {
    current: `${now} Up to date (checked ${when}).`,
    installing: `Installing ${u.version}…`,
    waiting: `${now} A new build is being written; checking again shortly.`,
    missing: `${now} No build found at that path yet (checked ${when}).`,
    "no-source": `${now} This copy wasn't built with build.sh, so there's nothing to watch.`,
    error: `${now} ${u.message || "Couldn't check for updates."} (Checked ${when}.)`,
  };
  updateStatusEl.textContent =
    (recent ? `Updated from ${lastUpdate.from} ${timeAgo(lastUpdate.at)}. ` : "") +
    (lines[u.status] || `${now} Checked ${when}.`);
  if (u.status === "error") {
    updateStatusEl.classList.add("error");
  } else if (u.status === "current") {
    updateStatusEl.classList.add("ok");
  }
}

// A build made by build.sh on this computer can watch its own file; a release
// build is updated by Firefox, from the manifest's update_url if it has one.
async function showUpdateMode() {
  let local = false;
  try {
    local = (await fetch(browser.runtime.getURL("build-info.json"))).ok;
  } catch (e) {}
  document.getElementById("update-dev").hidden = !local;
  const release = document.getElementById("update-release");
  release.hidden = local;
  if (!local) {
    const url = browser.runtime.getManifest().browser_specific_settings?.gecko?.update_url;
    release.textContent = url
      ? `You're running ${version}. Firefox checks for new versions by itself about once a day. To check now, open the Add-ons Manager, click the gear, and choose Check for Updates.`
      : `You're running ${version}. To update, download the new .xpi and install it the same way you installed this one. Your folders and settings are kept.`;
  }
}
showUpdateMode();

async function loadUpdates() {
  const data = await browser.storage.local.get(["updateStatus", "lastUpdate", "autoUpdate"]);
  autoUpdate.checked = data.autoUpdate !== false;
  describeUpdate(data);
}

autoUpdate.addEventListener("change", () => {
  browser.storage.local.set({ autoUpdate: autoUpdate.checked });
});
document.getElementById("update-now").addEventListener("click", async event => {
  event.target.disabled = true;
  try {
    await browser.runtime.sendMessage({ type: "update-check-now" });
  } finally {
    event.target.disabled = false;
  }
});
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.updateStatus || changes.lastUpdate || changes.autoUpdate)) {
    loadUpdates();
  }
});
loadUpdates();

/* ---- Folders and tabs --------------------------------------------------- */

const OPTION_DEFAULTS = { closeCollapses: true, trackOrigin: true, theme: true, followTheme: true, jumpToFolderTab: true, foldSpeed: "normal" };
const general = document.getElementById("general");

async function loadOptions() {
  const { options = {} } = await browser.storage.local.get("options");
  const o = { ...OPTION_DEFAULTS, ...options };
  for (const [key, value] of Object.entries(o)) {
    const input = general.querySelector(`[name="${key}"]`);
    if (!input) continue;
    if (input.type === "checkbox") input.checked = !!value;
    else input.value = value;
  }
  syncSubOptions();
}

// "Use my Firefox theme's colours" only matters with the Zen-style look on.
function syncSubOptions() {
  general.querySelector('[name="followTheme"]').disabled = !general.querySelector('[name="theme"]').checked;
}

general.addEventListener("change", async () => {
  syncSubOptions();
  // Keep settings saved elsewhere on this page, such as Meetings.
  const { options: saved = {} } = await browser.storage.local.get("options");
  const options = { ...saved };
  for (const key of Object.keys(OPTION_DEFAULTS)) {
    const input = general.querySelector(`[name="${key}"]`);
    options[key] = input.type === "checkbox" ? input.checked : input.value;
  }
  await browser.storage.local.set({ options });
});

/* ---- Meetings ---------------------------------------------------------------
   The setting is saved with the others as options.calendarMeetings; turning
   it on asks for access to calendar.google.com first, which must happen
   straight from the click. calendar.js does the rest and reports how it's
   going in storage.local as calendarStatus. */

const CALENDAR_ORIGINS = { origins: ["https://calendar.google.com/*"] };
const calendarBox = document.getElementById("calendarMeetings");
const calendarStatusEl = document.getElementById("calendar-status");

async function saveCalendarOption(on) {
  const { options = {} } = await browser.storage.local.get("options");
  await browser.storage.local.set({ options: { ...options, calendarMeetings: on } });
}

calendarBox.addEventListener("change", () => {
  if (calendarBox.checked) {
    browser.permissions.request(CALENDAR_ORIGINS).then(async granted => {
      calendarBox.checked = granted;
      await saveCalendarOption(granted);
    });
  } else {
    saveCalendarOption(false).then(() => browser.permissions.remove(CALENDAR_ORIGINS));
  }
});

const CALENDAR_STATUS_TEXT = {
  ok: "Working: Google Calendar is open and can send reminders.",
  starting: "Waiting for the Google Calendar tab to check in…",
  paused: "Paused: the Google Calendar tab stopped responding. Reload it.",
  "signed-out": "Paused: you're signed out of Google in the Calendar tab.",
  "": "Open Google Calendar in a tab, ideally pinned, to get reminders here.",
};

async function showCalendar() {
  const { options = {}, calendarStatus } = await browser.storage.local.get(["options", "calendarStatus"]);
  const on = !!options.calendarMeetings && (await browser.permissions.contains(CALENDAR_ORIGINS));
  calendarBox.checked = on;
  calendarStatusEl.hidden = !on;
  if (on) {
    let text = CALENDAR_STATUS_TEXT[calendarStatus?.status || ""] || "";
    if (calendarStatus?.lastReminder) {
      const at = new Date(calendarStatus.lastReminder).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      text += ` Last reminder: ${at}.`;
    }
    calendarStatusEl.textContent = text;
  }
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.calendarStatus || changes.options)) {
    showCalendar();
  }
});
showCalendar();

/* ---- Sync ---------------------------------------------------------------
   Saved with the others as options.syncFolders (only on this device);
   turning it on asks for the bookmarks permission first, straight from the
   click. sync.js does the rest and reports in storage.local as
   folderSyncStatus. */

const BOOKMARKS_PERMISSION = { permissions: ["bookmarks"] };
const syncBox = document.getElementById("syncFolders");
const syncStatusEl = document.getElementById("sync-status");

async function saveSyncOption(on) {
  const { options = {} } = await browser.storage.local.get("options");
  await browser.storage.local.set({ options: { ...options, syncFolders: on } });
}

syncBox.addEventListener("change", () => {
  if (syncBox.checked) {
    browser.permissions.request(BOOKMARKS_PERMISSION).then(async granted => {
      syncBox.checked = granted;
      await saveSyncOption(granted);
    });
  } else {
    saveSyncOption(false);
  }
});

async function showSync() {
  const { options = {}, folderSyncStatus: status } = await browser.storage.local.get(["options", "folderSyncStatus"]);
  const on = !!options.syncFolders && (await browser.permissions.contains(BOOKMARKS_PERMISSION));
  syncBox.checked = on;
  syncStatusEl.hidden = !on;
  if (!on) {
    return;
  }
  const setup = await browser.nestedFolders.getSetup().catch(() => ({}));
  let text;
  if (setup.syncSignedIn === false) {
    text = "This Firefox isn't signed in to Firefox Sync, so folders are only saved to bookmarks here.";
  } else if (setup.syncBookmarks === false) {
    text = "Bookmarks are turned off in Firefox's Sync settings, so folders won't reach your other devices.";
  } else if (status?.state === "error") {
    text = `Something went wrong: ${status.message}`;
  } else if (status?.state === "ok") {
    const at = new Date(status.at).toLocaleTimeString(undefined, { timeStyle: "short" });
    const n = status.tabs === 1 ? "1 tab" : `${status.tabs} tabs`;
    text = `Working: ${n} in folders and pinned, last checked at ${at}.`;
    if (setup.syncAddons === false) {
      text += " Add-ons are off in Firefox's Sync settings, so colours, icons and settings stay on this device.";
    }
    if (status.note) {
      text += ` ${status.note}`;
    }
  } else {
    text = "Starting…";
  }
  syncStatusEl.textContent = text;
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.folderSyncStatus || changes.options)) {
    showSync();
  }
  // Settings can change from another device while this page is open.
  if (area === "local" && changes.options) {
    loadOptions();
  }
});
showSync();

browser.runtime.getPlatformInfo().then(({ os }) => {
  if (os !== "mac") {
    for (const el of document.querySelectorAll(".close-key")) el.textContent = "Ctrl+W";
    for (const el of document.querySelectorAll(".alt-key")) el.textContent = "Alt";
  }
});

loadOptions();

/* ---- Folder icons -------------------------------------------------------
   Lists every folder, with its icon, and lets you pick one from icons.js.
   Choices are saved in storage.local as folderIcons, by folder path;
   folder-icons.js sends them to the sidebar. Opening this page with
   #icon=<path> (from "Change Icon…" in the sidebar) opens that folder's
   picker. */

const iconList = document.getElementById("icon-folders");
const iconEmpty = document.getElementById("icon-empty");
const pickerTemplate = document.getElementById("icon-picker-template");
const SVG_NS = "http://www.w3.org/2000/svg";
// Firefox's folder colours, near enough for a preview.
const GROUP_COLORS = {
  grey: "#8f8f9d", blue: "#3a8ee6", purple: "#9b6dff", cyan: "#14b8c9", green: "#3fb37f",
  yellow: "#e0b520", orange: "#f08a3c", red: "#e5484d", pink: "#e8619a",
};
const DEFAULT_FOLDER_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor"><path d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3.1l1.5 1.5H13A1.5 1.5 0 0 1 14.5 5.5v6.5A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12V4Z"/></svg>';
// The GitHub logo a folder named "GitHub" gets (from Octicons, as in parent.js).
const GITHUB_FOLDER_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>';
// The Jira logo a folder named "Jira" gets (as in parent.js).
const JIRA_FOLDER_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor"><path d="M12 0C14.2091 0 16 1.79086 16 4V12C16 14.2091 14.2091 16 12 16H4C1.79086 16 0 14.2091 0 12V4C0 1.79086 1.79086 0 4 0H12ZM2.71973 8.00391C2.71985 9.26623 3.71662 10.1279 5.10547 10.1279H6.02637V11.0674C6.02637 12.4838 6.85675 13.5 8.09473 13.5V8.4502C8.09473 8.18845 7.92852 8.00391 7.67188 8.00391H2.71973ZM5.16602 5.50977C5.16613 6.772 6.16209 7.61901 7.55078 7.61914H8.47168V8.55762C8.47168 9.97403 9.31768 10.9902 10.5557 10.9902V5.94043C10.5556 5.67881 10.3738 5.50977 10.1172 5.50977H5.16602ZM7.62695 3C7.62695 4.2624 8.62291 5.1249 10.0117 5.125H10.9326V6.04883C10.9328 7.46494 11.7633 8.48034 13.001 8.48047V3.43066C13.0008 3.18455 12.8346 3 12.5781 3H7.62695Z"/></svg>';
let folderIconChoices = {};
let openPickerPath = null;

const pathOf = title => String(title || "").split("/").map(p => p.trim()).filter(Boolean).join(" / ");

function svgElement(markup) {
  // icons.js is the add-on's own file; parse it as SVG rather than HTML.
  const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
  return document.importNode(doc.documentElement, true);
}

async function currentFolders() {
  const liveKeys = new Set(folders.map(f => pathOf(f.path)));
  const byPath = new Map();
  for (const g of await browser.tabGroups.query({})) {
    const segs = pathOf(g.title).split(" / ").filter(Boolean);
    // Parent folders count too, even before their placeholder exists.
    for (let i = 1; i <= segs.length; i++) {
      const path = segs.slice(0, i).join(" / ");
      if (!byPath.has(path) || i === segs.length) {
        byPath.set(path, { path, depth: i - 1, color: i === segs.length ? g.color : byPath.get(path)?.color || g.color, live: liveKeys.has(path) });
      }
    }
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function iconPreview(folder) {
  const box = document.createElement("span");
  box.className = "icon-preview";
  box.style.color = GROUP_COLORS[folder.color] || GROUP_COLORS.grey;
  const name = folderIconChoices[folder.path];
  const last = folder.path.split(" / ").at(-1).toLowerCase();
  const automatic = last === "github" ? GITHUB_FOLDER_ICON : last === "jira" ? JIRA_FOLDER_ICON : DEFAULT_FOLDER_ICON;
  box.append(svgElement((!folder.live && name && FOLDER_ICON_SVG(name)) || automatic));
  return box;
}

async function setFolderIcon(path, name) {
  const { folderIcons: saved = {} } = await browser.storage.local.get("folderIcons");
  if (name) saved[path] = name;
  else delete saved[path];
  await browser.storage.local.set({ folderIcons: saved });
}

function buildPicker(folder) {
  const picker = pickerTemplate.content.firstElementChild.cloneNode(true);
  const grid = picker.querySelector(".icon-grid");
  const search = picker.querySelector(".icon-search");
  const none = picker.querySelector(".icon-none");
  const current = folderIconChoices[folder.path] || "";
  const color = GROUP_COLORS[folder.color] || GROUP_COLORS.grey;

  const option = (name, label, markup, group) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "icon-option";
    b.title = label;
    b.dataset.name = name;
    b.dataset.search = `${label} ${name} ${group}`.toLowerCase();
    b.setAttribute("role", "option");
    b.setAttribute("aria-label", label);
    b.setAttribute("aria-selected", String(name === current));
    b.style.color = color;
    b.append(svgElement(markup));
    b.addEventListener("click", async () => {
      openPickerPath = null;
      await setFolderIcon(folder.path, name);
    });
    return b;
  };

  grid.append(option("", "Folder (default)", DEFAULT_FOLDER_ICON, "default folder"));
  let lastGroup = null;
  for (const icon of FOLDER_ICONS) {
    if (icon.group !== lastGroup) {
      const h = document.createElement("div");
      h.className = "icon-group";
      h.textContent = icon.group;
      grid.append(h);
      lastGroup = icon.group;
    }
    grid.append(option(icon.name, icon.label, FOLDER_ICON_SVG(icon.name), icon.group));
  }

  search.addEventListener("input", () => {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const el of grid.children) {
      if (el.classList.contains("icon-group")) {
        el.hidden = !!q;
      } else {
        el.hidden = !!q && !el.dataset.search.includes(q);
        shown += !el.hidden;
      }
    }
    none.hidden = shown > 0;
  });
  search.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      openPickerPath = null;
      renderIconFolders();
    }
  });
  return picker;
}

async function renderIconFolders() {
  const list = await currentFolders();
  iconList.textContent = "";
  iconEmpty.hidden = list.length > 0;
  for (const folder of list) {
    const li = document.createElement("li");
    li.className = "icon-folder";
    li.dataset.path = folder.path;
    li.style.setProperty("--depth", folder.depth);
    const row = document.createElement("div");
    row.className = "icon-row";
    const name = document.createElement("span");
    name.className = "icon-folder-name";
    name.textContent = folder.path.split(" / ").at(-1);
    name.title = folder.path;
    row.append(iconPreview(folder), name);
    if (folder.live) {
      const note = document.createElement("span");
      note.className = "hint icon-note";
      note.textContent = "Live folder";
      row.append(note);
    } else {
      const actions = document.createElement("span");
      actions.className = "actions";
      if (folderIconChoices[folder.path]) {
        const reset = document.createElement("button");
        reset.type = "button";
        reset.className = "secondary";
        reset.textContent = "Reset";
        reset.addEventListener("click", () => setFolderIcon(folder.path, ""));
        actions.append(reset);
      }
      const change = document.createElement("button");
      change.type = "button";
      change.className = "secondary";
      const open = openPickerPath === folder.path;
      change.textContent = open ? "Done" : "Change";
      change.setAttribute("aria-expanded", String(open));
      change.addEventListener("click", () => {
        openPickerPath = open ? null : folder.path;
        renderIconFolders();
      });
      actions.append(change);
      row.append(actions);
    }
    li.append(row);
    if (openPickerPath === folder.path && !folder.live) {
      li.append(buildPicker(folder));
    }
    iconList.append(li);
  }
  const openRow = openPickerPath && iconList.querySelector(`[data-path="${CSS.escape(openPickerPath)}"]`);
  if (openRow && openRow.dataset.scrolled !== "1") {
    openRow.querySelector(".icon-search")?.focus({ preventScroll: true });
  }
}

async function loadFolderIcons() {
  const { folderIcons: saved = {} } = await browser.storage.local.get("folderIcons");
  folderIconChoices = saved;
  await renderIconFolders();
}

// "Change Icon…" in the sidebar opens this page as #icon=<folder path>.
async function openIconFromHash() {
  const m = location.hash.match(/^#icon=(.*)$/);
  if (!m) return;
  openPickerPath = pathOf(decodeURIComponent(m[1]));
  history.replaceState(null, "", location.pathname);
  await renderIconFolders();
  const row = iconList.querySelector(`[data-path="${CSS.escape(openPickerPath)}"]`);
  row?.scrollIntoView({ block: "start", behavior: "smooth" });
  row?.querySelector(".icon-search")?.focus({ preventScroll: true });
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.folderIcons) loadFolderIcons();
});
for (const event of ["onCreated", "onUpdated", "onRemoved"]) {
  browser.tabGroups[event].addListener(() => renderIconFolders());
}
window.addEventListener("hashchange", openIconFromHash);
loadFolderIcons().then(openIconFromHash);

