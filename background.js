/* Nested Folders: background script.
 *
 * Firefox's tab groups are one level deep. This add-on treats a group named
 * "Work / Design" as a folder "Design" inside the folder "Work", and keeps the
 * real tab order matching that tree:
 *
 *   - Folders sit above loose tabs, in tree order: each folder is followed by
 *     its subfolders. Siblings keep the order you put them in, except that
 *     live folders (GitHub, Jira) always come after the others.
 *   - A parent folder that only holds subfolders is kept alive by one hidden
 *     placeholder tab (Firefox deletes a group when its last tab leaves).
 *
 * Everything here uses the public tabs and tabGroups APIs. The privileged part
 * (experiment/parent.js) only changes how the sidebar draws the folders.
 */
"use strict";

const SEP = "/";
const PLACEHOLDER_URL = browser.runtime.getURL("folder.html");
const NO_GROUP = -1;

const splitPath = title =>
  String(title || "")
    .split(SEP)
    .map(s => s.trim())
    .filter(Boolean);
const keyOf = segs => segs.join("\u0000");
const displayPath = segs => segs.join(" / ");
const isPlaceholder = tab => (tab.url || "").startsWith(PLACEHOLDER_URL);

// Paths of live folders (see live.js). A live folder keeps a placeholder so it
// stays visible even when it has no pull requests in it.
let liveKeys = new Set();
const inGroup = tab => tab.groupId != null && tab.groupId !== NO_GROUP;

/* ---- Scheduling: coalesce bursts of events into one pass per window ------ */

const timers = new Map();
const running = new Set();
const dirty = new Set();

function schedule(windowId, delay = 300) {
  if (windowId == null || windowId < 0) {
    return;
  }
  clearTimeout(timers.get(windowId));
  timers.set(
    windowId,
    setTimeout(() => {
      timers.delete(windowId);
      run(windowId);
    }, delay)
  );
}

async function run(windowId) {
  if (running.has(windowId)) {
    dirty.add(windowId);
    return;
  }
  running.add(windowId);
  try {
    await reconcile(windowId);
  } catch (e) {
    console.error("Nested Folders:", e);
  } finally {
    running.delete(windowId);
    if (dirty.delete(windowId)) {
      schedule(windowId);
    }
  }
}

/* ---- Reading the window's state ------------------------------------------ */

async function snapshot(windowId) {
  const [groups, tabs] = await Promise.all([
    browser.tabGroups.query({ windowId }),
    browser.tabs.query({ windowId }),
  ]);
  tabs.sort((a, b) => a.index - b.index);
  const first = new Map();
  const count = new Map();
  for (const t of tabs) {
    if (inGroup(t)) {
      if (!first.has(t.groupId)) {
        first.set(t.groupId, t.index);
      }
      count.set(t.groupId, (count.get(t.groupId) || 0) + 1);
    }
  }
  // Groups in tab-strip order, with their path.
  const nodes = groups
    .filter(g => first.has(g.id))
    .map(g => ({ g, segs: splitPath(g.title), first: first.get(g.id), size: count.get(g.id) }))
    .sort((a, b) => a.first - b.first);
  // The first group with a given path is the parent for that path; any later
  // group with the same name is treated as a separate folder.
  const byKey = new Map();
  for (const n of nodes) {
    if (n.segs.length && !byKey.has(keyOf(n.segs))) {
      byKey.set(keyOf(n.segs), n);
    }
  }
  return { tabs, nodes, byKey, pinned: tabs.filter(t => t.pinned).length };
}

function hasDescendants(node, nodes) {
  const key = keyOf(node.segs);
  const len = node.segs.length;
  return nodes.some(
    n => n !== node && n.segs.length > len && keyOf(n.segs.slice(0, len)) === key
  );
}

/* ---- Placeholder tabs ---------------------------------------------------- */

async function createPlaceholderTab(windowId, segs) {
  const url = `${PLACEHOLDER_URL}?path=${encodeURIComponent(displayPath(segs))}`;
  try {
    return await browser.tabs.create({
      windowId,
      url,
      active: false,
      discarded: true,
      title: displayPath(segs),
    });
  } catch (e) {
    // Some versions refuse to create discarded extension pages.
    return browser.tabs.create({ windowId, url, active: false });
  }
}

async function addPlaceholder(windowId, groupId, segs) {
  const tab = await createPlaceholderTab(windowId, segs);
  await browser.tabs.group({ tabIds: [tab.id], groupId });
  await browser.nestedFolders.hideTabs([tab.id]);
  return tab;
}

async function createParentFolder(windowId, segs, color) {
  const tab = await createPlaceholderTab(windowId, segs);
  const groupId = await browser.tabs.group({
    tabIds: [tab.id],
    createProperties: { windowId },
  });
  await browser.tabGroups.update(groupId, { title: displayPath(segs), color });
  await browser.nestedFolders.hideTabs([tab.id]);
  return groupId;
}

/* ---- One pass over a window ---------------------------------------------- */

async function reconcile(windowId) {
  let win;
  try {
    win = await browser.windows.get(windowId);
  } catch (e) {
    return; // window closed
  }
  if (win.type !== "normal") {
    return;
  }

  // 1. Make sure every folder's parents exist ("Work / Design" needs "Work").
  let state = await snapshot(windowId);
  for (const n of [...state.nodes]) {
    for (let i = 1; i < n.segs.length; i++) {
      const segs = n.segs.slice(0, i);
      if (!state.byKey.has(keyOf(segs))) {
        await createParentFolder(windowId, segs, n.g.color);
        state = await snapshot(windowId);
      }
    }
  }

  // 2. Placeholders: exactly one in each parent folder, none anywhere else.
  const placeholders = new Map(); // groupId -> tab
  const remove = [];
  const hide = [];
  for (const t of state.tabs) {
    if (!isPlaceholder(t)) {
      continue;
    }
    if (!inGroup(t) || placeholders.has(t.groupId)) {
      remove.push(t.id);
    } else {
      placeholders.set(t.groupId, t);
    }
  }
  for (const n of state.nodes) {
    const ph = placeholders.get(n.g.id);
    const canonical = state.byKey.get(keyOf(n.segs)) === n;
    const needsPlaceholder =
      canonical && (hasDescendants(n, state.nodes) || liveKeys.has(keyOf(n.segs)));
    if (needsPlaceholder && !ph) {
      await addPlaceholder(windowId, n.g.id, n.segs);
    } else if (!needsPlaceholder && ph) {
      remove.push(ph.id);
    } else if (ph) {
      hide.push(ph.id);
    }
  }
  if (remove.length) {
    await browser.tabs.remove(remove);
  }
  if (hide.length) {
    // Also re-marks placeholders after a restart, so they're cleaned up if
    // the add-on is ever removed.
    await browser.nestedFolders.hideTabs(hide);
  }

  // 3. Order: folders right after pinned tabs, each followed by its subfolders.
  await arrange(windowId);
}

async function arrange(windowId) {
  let state = await snapshot(windowId);

  // Build the tree. A folder's parent is its nearest existing ancestor path.
  const children = new Map(state.nodes.map(n => [n, []]));
  const roots = [];
  for (const n of state.nodes) {
    let parent = null;
    for (let i = n.segs.length - 1; i >= 1 && !parent; i--) {
      const p = state.byKey.get(keyOf(n.segs.slice(0, i)));
      if (p && p !== n) {
        parent = p;
      }
    }
    (parent ? children.get(parent) : roots).push(n);
  }

  // Live folders go below their ordinary siblings, and so does a parent
  // folder that holds only live folders, so they end up at the bottom of the
  // list. A "GitHub" or "Jira" folder with a live folder in it goes there
  // whatever else it holds. Any other parent with tabs of its own stays where
  // you put it, with its live folders at the bottom inside it.
  const ownTabs = new Map();
  for (const t of state.tabs) {
    if (inGroup(t) && !isPlaceholder(t)) {
      ownTabs.set(t.groupId, (ownTabs.get(t.groupId) || 0) + 1);
    }
  }
  const isLive = n => liveKeys.has(keyOf(n.segs));
  const holdsLive = n => children.get(n).some(k => isLive(k) || holdsLive(k));
  const isService = n => /^(github|jira)$/i.test(n.segs.at(-1) || "");
  const sinks = new Map();
  const sinksDown = n => {
    if (!sinks.has(n)) {
      const kids = children.get(n);
      kids.forEach(sinksDown);
      sinks.set(
        n,
        isLive(n) ||
          (isService(n) && holdsLive(n)) ||
          (kids.length > 0 && !ownTabs.get(n.g.id) && kids.every(k => sinks.get(k)))
      );
    }
    return sinks.get(n);
  };
  // Sorting is stable, so each group keeps its own order.
  const liveLast = list => list.sort((a, b) => sinksDown(a) - sinksDown(b));
  liveLast(roots);
  for (const kids of children.values()) {
    liveLast(kids);
  }

  const order = [];
  const walk = n => {
    order.push(n.g.id);
    children.get(n).forEach(walk);
  };
  roots.forEach(walk);

  // Move each folder into place. Everything before the cursor is already in
  // its final spot, so every move is towards the top and never ambiguous.
  let cursor = state.pinned;
  for (const groupId of order) {
    const node = state.nodes.find(n => n.g.id === groupId);
    if (!node) {
      continue;
    }
    if (node.first !== cursor) {
      await browser.tabGroups.move(groupId, { index: cursor });
      state = await snapshot(windowId);
    }
    const moved = state.nodes.find(n => n.g.id === groupId);
    cursor += moved ? moved.size : 0;
  }
}

/* ---- "New Subfolder" on the tab context menu ----------------------------- */

browser.menus.create({
  id: "nested-folders-new-subfolder",
  title: "Move to New Subfolder",
  contexts: ["tab"],
});

browser.menus.onShown.addListener((info, tab) => {
  const visible = !!tab && inGroup(tab) && !isPlaceholder(tab);
  browser.menus.update("nested-folders-new-subfolder", { visible });
  browser.menus.refresh();
});

browser.menus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "nested-folders-new-subfolder" || !tab || !inGroup(tab)) {
    return;
  }
  const windowId = tab.windowId;
  const parent = await browser.tabGroups.get(tab.groupId);
  const parentSegs = splitPath(parent.title);

  // Move every highlighted tab if the clicked one is part of the selection.
  let tabIds = [tab.id];
  if (tab.highlighted) {
    const selected = await browser.tabs.query({ windowId, highlighted: true });
    tabIds = selected.filter(t => !t.pinned).map(t => t.id);
  }

  // Pick a free name: "New Folder", "New Folder 2", ...
  const state = await snapshot(windowId);
  let name = "New Folder";
  for (let i = 2; state.byKey.has(keyOf([...parentSegs, name])); i++) {
    name = `New Folder ${i}`;
  }

  // Keep the parent alive first, in case these are its last tabs.
  const hasPlaceholder = state.tabs.some(t => isPlaceholder(t) && t.groupId === parent.id);
  if (!hasPlaceholder) {
    await addPlaceholder(windowId, parent.id, parentSegs);
  }

  const groupId = await browser.tabs.group({ tabIds, createProperties: { windowId } });
  await browser.tabGroups.update(groupId, {
    title: displayPath([...parentSegs, name]),
    color: parent.color,
  });
  schedule(windowId, 0);
});

/* ---- Listen for anything that can change the tree ------------------------ */

browser.tabGroups.onCreated.addListener(g => schedule(g.windowId));
browser.tabGroups.onUpdated.addListener(g => schedule(g.windowId));
browser.tabGroups.onMoved.addListener(g => schedule(g.windowId));
browser.tabGroups.onRemoved.addListener((g, info) => {
  if (!info?.isWindowClosing) {
    schedule(g.windowId);
  }
});
browser.tabs.onCreated.addListener(t => schedule(t.windowId));
browser.tabs.onMoved.addListener((id, info) => schedule(info.windowId));
browser.tabs.onAttached.addListener((id, info) => schedule(info.newWindowId));
browser.tabs.onDetached.addListener((id, info) => schedule(info.oldWindowId));
browser.tabs.onRemoved.addListener((id, info) => {
  if (!info.isWindowClosing) {
    schedule(info.windowId);
  }
});
browser.tabs.onUpdated.addListener((id, changeInfo, tab) => {
  if ("groupId" in changeInfo || "pinned" in changeInfo) {
    schedule(tab.windowId);
  }
});
browser.windows.onCreated.addListener(w => schedule(w.id, 1000));

/* ---- Start --------------------------------------------------------------- */

function scheduleAllWindows(delay = 500) {
  return browser.windows.getAll({ windowTypes: ["normal"] }).then(wins => {
    for (const w of wins) {
      schedule(w.id, delay);
    }
  });
}

/* ---- Options from the settings page -------------------------------------
   Stored as one object, "options", in storage.local. Missing values mean the
   defaults, which the privileged part fills in. */

async function pushOptions() {
  const { options = {} } = await browser.storage.local.get("options");
  await browser.nestedFolders.setOptions(options);
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.options) {
    pushOptions().catch(e => console.error("Nested Folders:", e));
  }
});

(async () => {
  await browser.nestedFolders.init();
  await pushOptions();
  await startFolderIcons(); // folder-icons.js
  await startLiveFolders(); // live.js
  await startCalendar(); // calendar.js
  await startFolderSync(); // sync.js
  await scheduleAllWindows();
  // Firefox may show the placeholders again while it finishes installing an
  // update of this add-on; hide them again once it's done.
  setTimeout(() => scheduleAllWindows(), 5000);
})();
