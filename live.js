/* Nested Folders: live folders.
 *
 * A live folder fills itself with your open GitHub pull requests or Jira
 * issues and keeps that list current, like Zen's and Arc's live folders:
 *
 *   - It reads the list with this browser's sign-in (through the privileged
 *     part): https://github.com/pulls, or the Jira site's REST API. So there's
 *     no token to set up. If you're signed out it says so on the settings page
 *     and leaves the folder alone.
 *   - New items open as unloaded tabs, so they cost almost nothing until you
 *     click them.
 *   - When a pull request is merged or closed, an issue is done, or either
 *     stops matching, its tab closes (unless it's the tab you're looking at).
 *   - Close an item's tab yourself, or drag it out of the folder, and it stays
 *     gone until the list stops including it.
 *   - A failed refresh never closes anything.
 *
 * Settings live in storage.local and are edited on the options page.
 * Loaded after background.js and uses its helpers.
 */
"use strict";

const LIVE_TAB_KEY = "liveItem"; // sessions.setTabValue key: { folder, item }
const MAX_ITEMS = 100;
const RETRY_AFTER_ERROR_MIN = 5;

function newLiveFolder(overrides = {}) {
  if (overrides.source === "jira") {
    return {
      id: crypto.randomUUID(),
      source: "jira",
      path: "Jira / My Issues",
      color: "blue",
      site: "",
      assignee: true,
      reporter: false,
      watcher: false,
      openSprints: false,
      jql: "",
      intervalMinutes: 30,
      ...overrides,
    };
  }
  return {
    id: crypto.randomUUID(),
    source: "github",
    path: "GitHub / Pull Requests",
    color: "grey",
    reviewRequested: true,
    authorMe: true,
    assignedMe: false,
    includeDrafts: false,
    excludeRepos: [],
    extraQuery: "",
    intervalMinutes: 30,
    ...overrides,
  };
}

const live = {
  folders: [],
  status: {}, // folder id -> { lastFetched, lastError, errorCode, count }
  dismissed: {}, // folder id -> [item ids the user closed]
  tabs: new Map(), // tab id -> { folder, item }
  closing: new Set(), // tab ids we're closing ourselves
  queue: Promise.resolve(),
};

class LiveError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/* ---- Settings and state ------------------------------------------------- */

async function loadLiveSettings() {
  const s = await browser.storage.local.get([
    "liveFolders",
    "liveStatus",
    "liveDismissed",
    "liveInitialized",
  ]);
  if (!s.liveInitialized) {
    // First run: one folder with the PRs you created and the ones waiting on
    // your review, without drafts.
    s.liveFolders = [newLiveFolder()];
    await browser.storage.local.set({ liveFolders: s.liveFolders, liveInitialized: true });
  }
  live.folders = Array.isArray(s.liveFolders) ? s.liveFolders : [];
  live.status = s.liveStatus || {};
  live.dismissed = s.liveDismissed || {};
  liveKeys = new Set(live.folders.map(f => keyOf(splitPath(f.path))).filter(Boolean));
  // Awaited: a Jira site must be known to the privileged part before a refresh
  // asks it for that site.
  await pushLiveDecorations();
}

function saveLiveState() {
  return browser.storage.local.set({ liveStatus: live.status, liveDismissed: live.dismissed });
}

const sourceOf = f => (f.source === "jira" ? "jira" : "github");

// Tell the privileged part which folders are live (it gives them a PR or
// ticket icon, and a warning colour if the last refresh failed), and which
// Jira sites it may then fetch from.
function pushLiveDecorations() {
  const folders = live.folders.map(f => ({
    path: f.path,
    error: live.status[f.id]?.lastError || "",
    source: sourceOf(f),
    host: sourceOf(f) === "jira" ? jiraHost(f.site) || "" : "",
  }));
  return browser.nestedFolders.setLiveFolders(folders).catch(e => console.error(e));
}

/* ---- Talking to GitHub -------------------------------------------------- */

function buildQuery(f) {
  const parts = ["is:pr", "is:open", "archived:false", "sort:updated-desc"];
  if (!f.includeDrafts) {
    parts.push("draft:false");
  }
  for (const repo of f.excludeRepos || []) {
    if (repo.trim()) {
      parts.push(`-repo:${repo.trim()}`);
    }
  }
  const who = [
    f.reviewRequested && "user-review-requested:@me",
    f.authorMe && "author:@me",
    f.assignedMe && "assignee:@me",
  ].filter(Boolean);
  if (who.length) {
    parts.push(`(${who.join(" OR ")})`);
  }
  if (f.extraQuery?.trim()) {
    parts.push(f.extraQuery.trim());
  }
  return { query: parts.join(" "), hasFilter: who.length > 0 || !!f.extraQuery?.trim() };
}

function tryJSON(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

// GitHub's pull request dashboard data. Searched for rather than read from a
// fixed path, so small changes to GitHub's page don't break it.
function findResults(data, depth = 0) {
  if (!data || typeof data !== "object" || depth > 8) {
    return null;
  }
  if (Array.isArray(data.pullsDashboardSurfaceContentRoute?.results)) {
    return data.pullsDashboardSurfaceContentRoute.results;
  }
  for (const value of Object.values(data)) {
    const found = findResults(value, depth + 1);
    if (found) {
      return found;
    }
  }
  return null;
}

async function fetchPullRequests(f) {
  const { query, hasFilter } = buildQuery(f);
  if (!hasFilter) {
    throw new LiveError("no-filter", "Pick at least one kind of pull request to show.");
  }
  const url = new URL("https://github.com/pulls");
  url.searchParams.set("q", query);

  let res;
  try {
    // Made by the privileged part so the request carries the browser's GitHub
    // sign-in (an add-on's own fetch() doesn't).
    res = await browser.nestedFolders.fetchSignedIn(url.href, { Accept: "application/json" });
  } catch (e) {
    throw new LiveError("network", "Couldn't reach GitHub.");
  }
  if (res.status === 404 || res.status === 401 || /\/login\b/.test(res.url)) {
    throw new LiveError("signed-out", "Not signed in to GitHub in this browser.");
  }
  if (res.status < 200 || res.status >= 300) {
    throw new LiveError("http", `GitHub returned an error (${res.status}).`);
  }

  const text = res.text;
  let results = findResults(tryJSON(text));
  if (!results) {
    // An HTML page instead of JSON: look for the data the page embeds.
    const doc = new DOMParser().parseFromString(text, "text/html");
    // Signed-in GitHub pages name the user here; signed-out pages leave it empty.
    if (doc.querySelector('meta[name="user-login"]')?.content === "") {
      throw new LiveError("signed-out", "Not signed in to GitHub in this browser.");
    }
    for (const script of doc.querySelectorAll('script[type="application/json"]')) {
      results = findResults(tryJSON(script.textContent));
      if (results) {
        break;
      }
    }
  }
  if (!results) {
    throw new LiveError("format", "Couldn't read GitHub's pull request list. GitHub may have changed its page.");
  }

  return results.slice(0, MAX_ITEMS).map(pr => {
    const repo = pr.repoNameWithOwner || pr.repository?.nameWithOwner || "";
    return {
      id: `${repo}#${pr.number}`.toLowerCase(),
      url: pr.permalink || pr.url || `https://github.com/${repo}/pull/${pr.number}`,
      title: pr.title || `${repo}#${pr.number}`,
    };
  });
}

/* ---- Talking to Jira ---------------------------------------------------- */

// The host of a Jira site as typed in the settings: "yourco.atlassian.net",
// or any address on it, like a pasted issue link. Null if it isn't one.
function jiraHost(site) {
  let text = String(site || "").trim();
  if (!text) {
    return null;
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    text = `https://${text}`;
  }
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || url.port || url.username || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)) {
      return null;
    }
    return url.hostname.toLowerCase();
  } catch (e) {
    return null;
  }
}

// The extra search as JQL. A pasted saved-filter link becomes "filter = N".
// Its own ORDER BY, if it has one, replaces the default order.
function splitExtraJql(text) {
  let extra = String(text || "").trim();
  const filter = /^https?:\/\/\S*?(?:[?&]filter=|\/filters?\/)(\d+)/i.exec(extra);
  if (filter) {
    extra = `filter = ${filter[1]}`;
  }
  const at = extra.search(/\border\s+by\b/i);
  if (at === -1) {
    return { where: extra, order: "" };
  }
  return { where: extra.slice(0, at).trim(), order: extra.slice(at).trim() };
}

function buildJql(f) {
  const who = [
    f.assignee && "assignee = currentUser()",
    f.reporter && "reporter = currentUser()",
    f.watcher && "watcher = currentUser()",
  ].filter(Boolean);
  const { where, order } = splitExtraJql(f.jql);
  const parts = ["statusCategory != Done"];
  if (who.length) {
    parts.push(`(${who.join(" OR ")})`);
  }
  if (f.openSprints) {
    parts.push("sprint in openSprints()");
  }
  if (where) {
    parts.push(`(${where})`);
  }
  return {
    jql: `${parts.join(" AND ")} ${order || "ORDER BY updated DESC"}`,
    // Not every open issue on the site: something has to narrow it down.
    hasFilter: who.length > 0 || !!where,
  };
}

async function jiraRequest(host, path) {
  try {
    return await browser.nestedFolders.fetchSignedIn(`https://${host}${path}`, {
      Accept: "application/json",
    });
  } catch (e) {
    throw new LiveError("network", `Couldn't reach ${host}.`);
  }
}

// Jira's own error text, from a reply like {"errorMessages": ["..."]}.
function jiraMessage(res) {
  const data = tryJSON(res.text);
  const messages = [...(data?.errorMessages || []), ...Object.values(data?.errors || {})];
  return messages.filter(m => typeof m === "string").join(" ");
}

const signedOutOfJira = res => res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400);

async function fetchJiraIssues(f) {
  const host = jiraHost(f.site);
  if (!host) {
    throw new LiveError("no-site", "Enter your Jira site, like yourco.atlassian.net.");
  }
  const { jql, hasFilter } = buildJql(f);
  if (!hasFilter) {
    throw new LiveError("no-filter", "Pick at least one kind of issue to show, or add a JQL search.");
  }

  // Asked first: a signed-out search can quietly come back empty.
  const me = await jiraRequest(host, "/rest/api/2/myself");
  if (signedOutOfJira(me)) {
    throw new LiveError("signed-out", "Not signed in to Jira in this browser.");
  }
  if (me.status === 404) {
    throw new LiveError("not-jira", `${host} doesn't look like a Jira site.`);
  }
  if (me.status < 200 || me.status >= 300) {
    throw new LiveError("http", `Jira returned an error (${me.status}).`);
  }

  const params = new URLSearchParams({ jql, fields: "summary", maxResults: String(MAX_ITEMS) });
  // Jira Cloud's search, then the one Jira Server and Data Center have.
  let res = await jiraRequest(host, `/rest/api/3/search/jql?${params}`);
  if (res.status === 404) {
    res = await jiraRequest(host, `/rest/api/2/search?${params}`);
  }
  if (signedOutOfJira(res)) {
    throw new LiveError("signed-out", "Not signed in to Jira in this browser.");
  }
  if (res.status === 400) {
    const why = jiraMessage(res);
    throw new LiveError("query", `Jira didn't accept the search${why ? `: ${why}` : "."}`);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new LiveError("http", `Jira returned an error (${res.status}).`);
  }
  const issues = tryJSON(res.text)?.issues;
  if (!Array.isArray(issues)) {
    throw new LiveError("format", "Couldn't read Jira's issue list.");
  }
  return issues
    .filter(issue => typeof issue?.key === "string")
    .slice(0, MAX_ITEMS)
    .map(issue => {
      const key = issue.key.toUpperCase();
      const summary = typeof issue.fields?.summary === "string" ? issue.fields.summary.trim() : "";
      return {
        id: key,
        url: `https://${host}/browse/${encodeURIComponent(key)}`,
        title: summary ? `${key} ${summary}` : key,
      };
    });
}

/* ---- Each kind of live folder ------------------------------------------- */

const PR_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i;
const ISSUE_URL = /^https:\/\/([^/]+)\/browse\/([A-Z][A-Z0-9_]*-\d+)(?:[/?#]|$)/i;

const SOURCES = {
  github: {
    fetch: fetchPullRequests,
    // The pull request a tab shows, if any, as an item id.
    idOf(url) {
      const m = PR_URL.exec(url || "");
      return m ? `${m[1]}#${m[2]}`.toLowerCase() : null;
    },
  },
  jira: {
    fetch: fetchJiraIssues,
    idOf(url, f) {
      const m = ISSUE_URL.exec(url || "");
      return m && m[1].toLowerCase() === jiraHost(f.site) ? m[2].toUpperCase() : null;
    },
  },
};

/* ---- Keeping the folder's tabs in line with the list --------------------- */

async function findLiveGroup(f) {
  const key = keyOf(splitPath(f.path));
  const groups = await browser.tabGroups.query({});
  return groups.find(g => keyOf(splitPath(g.title)) === key) || null;
}

async function ensureLiveGroup(f) {
  const existing = await findLiveGroup(f);
  if (existing) {
    return existing;
  }
  const win = await browser.windows.getLastFocused({ windowTypes: ["normal"] });
  const groupId = await createParentFolder(win.id, splitPath(f.path), f.color || "grey");
  schedule(win.id);
  return browser.tabGroups.get(groupId);
}

async function syncLiveFolder(f, items) {
  const group = await ensureLiveGroup(f);
  const tabs = await browser.tabs.query({ windowId: group.windowId });
  const inFolder = tabs.filter(t => t.groupId === group.id && !isPlaceholder(t));

  const ours = new Map(); // item id -> tab this folder opened
  const showing = new Set(); // items already open in the folder, ours or not
  for (const t of inFolder) {
    const value = await browser.sessions.getTabValue(t.id, LIVE_TAB_KEY);
    if (value?.folder === f.id) {
      ours.set(value.item, t);
      live.tabs.set(t.id, value);
    }
    const shown = SOURCES[sourceOf(f)].idOf(t.url, f);
    if (shown) {
      showing.add(shown);
    }
  }

  const wanted = new Map(items.map(i => [i.id, i]));

  // Close tabs for items that are no longer listed, except the one in view.
  const close = [];
  for (const [item, t] of ours) {
    if (!wanted.has(item) && !t.active) {
      close.push(t.id);
      live.closing.add(t.id);
      live.tabs.delete(t.id);
    }
  }
  if (close.length) {
    await browser.tabs.remove(close);
  }

  // Forget dismissals for items the list no longer has.
  live.dismissed[f.id] = (live.dismissed[f.id] || []).filter(id => wanted.has(id));
  const dismissed = new Set(live.dismissed[f.id]);

  // Open the new ones, unloaded, in the list's order (most recently updated).
  for (const item of items) {
    if (ours.has(item.id) || showing.has(item.id) || dismissed.has(item.id)) {
      continue;
    }
    let tab;
    try {
      tab = await browser.tabs.create({
        windowId: group.windowId,
        url: item.url,
        title: item.title,
        discarded: true,
        active: false,
      });
    } catch (e) {
      tab = await browser.tabs.create({ windowId: group.windowId, url: item.url, active: false });
    }
    const value = { folder: f.id, item: item.id };
    live.tabs.set(tab.id, value);
    await browser.sessions.setTabValue(tab.id, LIVE_TAB_KEY, value);
    await browser.tabs.group({ tabIds: [tab.id], groupId: group.id });
  }
}

/* ---- Refreshing --------------------------------------------------------- */

function enqueue(task) {
  live.queue = live.queue.then(task).catch(e => console.error("Nested Folders live:", e));
  return live.queue;
}

async function refreshLiveFolder(f) {
  const status = (live.status[f.id] ||= {});
  try {
    // Show the folder straight away, even before the first successful refresh.
    await ensureLiveGroup(f);
    const items = await SOURCES[sourceOf(f)].fetch(f);
    await syncLiveFolder(f, items);
    Object.assign(status, { lastFetched: Date.now(), lastError: null, errorCode: null, count: items.length });
  } catch (e) {
    console.warn("Nested Folders live:", f.path, e);
    Object.assign(status, {
      lastFetched: Date.now(),
      lastError: e.message || String(e),
      errorCode: e.code || "error",
    });
  }
  await saveLiveState();
  pushLiveDecorations();
  browser.runtime.sendMessage({ type: "live-status" }).catch(() => {});
}

function isDue(f, now = Date.now()) {
  const status = live.status[f.id];
  if (!status?.lastFetched) {
    return true;
  }
  const minutes = status.lastError
    ? Math.min(RETRY_AFTER_ERROR_MIN, f.intervalMinutes || 30)
    : f.intervalMinutes || 30;
  return now - status.lastFetched >= minutes * 60 * 1000;
}

function refreshDue() {
  for (const f of live.folders) {
    if (isDue(f)) {
      enqueue(() => refreshLiveFolder(f));
    }
  }
}

/* ---- Noticing what you do with live tabs -------------------------------- */

function dismiss(folderId, itemId) {
  const list = (live.dismissed[folderId] ||= []);
  if (!list.includes(itemId)) {
    list.push(itemId);
  }
  saveLiveState();
}

browser.tabs.onRemoved.addListener((tabId, info) => {
  if (live.closing.delete(tabId)) {
    return;
  }
  const value = live.tabs.get(tabId);
  live.tabs.delete(tabId);
  if (value && !info.isWindowClosing) {
    dismiss(value.folder, value.item);
  }
});

// Dragging an item's tab out of its live folder keeps it as an ordinary tab.
browser.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!("groupId" in changeInfo) || !live.tabs.has(tabId)) {
    return;
  }
  const value = live.tabs.get(tabId);
  const folder = live.folders.find(f => f.id === value.folder);
  let stillInside = false;
  if (folder && changeInfo.groupId !== NO_GROUP) {
    const group = await browser.tabGroups.get(changeInfo.groupId).catch(() => null);
    stillInside = !!group && keyOf(splitPath(group.title)) === keyOf(splitPath(folder.path));
  }
  if (!stillInside) {
    live.tabs.delete(tabId);
    await browser.sessions.removeTabValue(tabId, LIVE_TAB_KEY).catch(() => {});
    dismiss(value.folder, value.item);
  }
});

/* ---- Settings page messages and settings changes ------------------------ */

browser.runtime.onMessage.addListener(message => {
  switch (message?.type) {
    case "live-refresh": {
      const targets = live.folders.filter(f => !message.id || f.id === message.id);
      return Promise.all(targets.map(f => enqueue(() => refreshLiveFolder(f)))).then(() => live.status);
    }
    case "live-get-status":
      return Promise.resolve(live.status);
    case "live-new-folder":
      return Promise.resolve(newLiveFolder({ source: message.source === "jira" ? "jira" : "github" }));
    // Used by the test harness to check syncing without a sign-in.
    case "live-test-sync": {
      const f = live.folders.find(x => x.id === message.id);
      return f ? enqueue(() => syncLiveFolder(f, message.items)) : Promise.resolve();
    }
  }
  return undefined;
});

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !changes.liveFolders) {
    return;
  }
  const before = new Map((changes.liveFolders.oldValue || []).map(f => [f.id, JSON.stringify(f)]));
  await loadLiveSettings();
  // Refresh folders that are new or whose settings changed.
  for (const f of live.folders) {
    if (before.get(f.id) !== JSON.stringify(f)) {
      enqueue(() => refreshLiveFolder(f));
    }
  }
  scheduleAllWindows(300);
});

browser.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "live-tick") {
    refreshDue();
  }
});

/* ---- Start -------------------------------------------------------------- */

async function startLiveFolders() {
  await loadLiveSettings();
  // Re-learn which open tabs belong to live folders (after a restart).
  for (const t of await browser.tabs.query({})) {
    const value = await browser.sessions.getTabValue(t.id, LIVE_TAB_KEY).catch(() => null);
    if (value?.folder) {
      live.tabs.set(t.id, value);
    }
  }
  browser.alarms.create("live-tick", { periodInMinutes: 1 });
  // Show every live folder right away, then refresh the ones that are due.
  setTimeout(() => {
    for (const f of live.folders) {
      enqueue(() => ensureLiveGroup(f));
    }
    refreshDue();
  }, 3000);
}
