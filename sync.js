/* Nested Folders: syncing folders between devices.
 *
 * Firefox Sync doesn't sync open tabs or tab groups (other devices only see
 * them as a list), so folders are mirrored into a bookmark folder, which Sync
 * handles very well:
 *
 *   Other Bookmarks
 *     Nested Folders            <- fixed id, so every device shares one
 *       Pinned Tabs             <- also a fixed id: the pinned tabs, in order
 *       Work                    <- a folder
 *         Design doc            <- a folder tab: its name and original page
 *         Design                <- a subfolder (after the folder's tabs)
 *
 * Each pass compares the folders, the bookmarks, and the state the two last
 * agreed on (saved in storage.local), so it can tell which side changed:
 *
 *   - A tab added to a folder becomes a bookmark; a bookmark from another
 *     device opens as an unloaded tab in its folder.
 *   - Pinned tabs work the same way, through Pinned Tabs. Each is saved with
 *     the page it was pinned at, not wherever it has browsed to since.
 *   - Closing a folder tab or pinned tab, or taking it out of its folder or
 *     unpinning it, deletes its bookmark. Closing a window doesn't: those tabs open again in another
 *     window, so folders aren't lost with a window.
 *   - Renames, original pages, moves between folders and the order of tabs
 *     and folders go whichever way they changed. If both changed, the
 *     bookmark (the other device) wins, except for order, where this one does.
 *   - Live folders stay on each device; what a tab has browsed to since
 *     isn't synced, and neither is whether a folder is open.
 *
 * Folder colours, folder icons and the settings go through storage.sync,
 * which Sync carries when "Add-ons" is on.
 *
 * Each tab's bookmark id is kept with the tab (sessions.setTabValue), so it
 * survives restarts. Loaded after background.js and uses its helpers.
 */
"use strict";

const SYNC_TAB_KEY = "syncGuid";
const SYNC_STATE_KEY = "folderSync"; // storage.local: what both sides last agreed on
const SYNC_STATUS_KEY = "folderSyncStatus"; // storage.local: shown on the settings page
const SYNC_DELAY_MS = 1500;
const SYNC_SAFETY_MS = 5 * 60 * 1000; // also check now and then, in case an event was missed
const SYNCABLE_URL = /^(https?|file):/i;
const MAX_DELETED = 500;
// Settings that follow you between devices. Meetings need a permission on
// each device, and sync itself is turned on per device.
const SYNCED_OPTIONS = ["closeCollapses", "theme", "foldSpeed", "trackOrigin", "followTheme", "jumpToFolderTab"];
const COLORS_KEY = "folderColors"; // storage.sync: { path: color }
// The path pinned tabs sync under. No folder can have it (folder paths never
// contain this character).
const PINNED = "\u0000pinned";

const fsync = {
  on: false,
  ready: false, // the previous session has been restored
  timer: null,
  safety: null,
  running: false,
  again: false,
  state: null,
  pinnedId: null, // the Pinned Tabs bookmark folder
  tabGuids: new Map(), // tab id -> bookmark id, for noticing closed tabs
  // Which way to settle order where things were added this pass: by path for
  // tabs, by parent path for folders.
  hints: null,
};

const emptyState = () => ({
  items: {}, // bookmark id -> { path, title, url, custom } (custom: the title is a name you gave the tab)
  order: {}, // path -> bookmark ids of its tabs, in order
  folders: {}, // parent path ("" for the top) -> subfolder names, in order
  colors: {}, // path -> colour
  settings: {}, // { options, icons } as last synced
  pending: [], // bookmark ids of tabs closed here, still to delete
  deleted: [], // bookmark ids deleted from here, so a reopened tab starts afresh
});

// The same page, loosely: like pageKey in experiment/parent.js.
function looseKey(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      u.hash = "";
      return u.href;
    }
    return u.host.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search;
  } catch (e) {
    return String(url || "");
  }
}

// Firefox shows a page's address as its title until the page says otherwise.
function titleIsAddress(title, url) {
  const bare = String(url || "").replace(/^[a-z]+:\/\//i, "");
  return !title || title === url || bare.startsWith(title);
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const parentPath = segs => displayPath(segs.slice(0, -1));
const cleanName = title => String(title || "").replace(/\//g, "∕").trim() || "Untitled";

async function setSyncStatus(status) {
  await browser.storage.local.set({ [SYNC_STATUS_KEY]: { ...status, at: Date.now() } });
}

async function saveSyncState() {
  fsync.state.deleted = fsync.state.deleted.slice(-MAX_DELETED);
  await browser.storage.local.set({ [SYNC_STATE_KEY]: fsync.state });
}

/* ---- Reading both sides -------------------------------------------------- */

async function readFolders() {
  const wins = (await browser.windows.getAll({ windowTypes: ["normal"] })).filter(w => !w.incognito);
  const tabs = []; // folder tabs and pinned tabs that sync
  const strays = []; // tabs that have a bookmark id but no longer sync (left their folder, unpinned)
  const groups = []; // canonical folders, in strip order
  for (const w of wins) {
    const [wGroups, wTabs] = await Promise.all([
      browser.tabGroups.query({ windowId: w.id }),
      browser.tabs.query({ windowId: w.id }),
    ]);
    wTabs.sort((a, b) => a.index - b.index);
    const byId = new Map(wGroups.map(g => [g.id, g]));
    const first = new Map();
    for (const t of wTabs) {
      if (inGroup(t) && !first.has(t.groupId)) {
        first.set(t.groupId, t.index);
      }
    }
    const seenPaths = new Set();
    for (const g of [...wGroups].sort((a, b) => (first.get(a.id) ?? 1e9) - (first.get(b.id) ?? 1e9))) {
      const segs = splitPath(g.title);
      const path = displayPath(segs);
      if (!segs.length || seenPaths.has(path) || !first.has(g.id)) {
        continue;
      }
      seenPaths.add(path);
      groups.push({ id: g.id, windowId: w.id, segs, path, color: g.color, live: liveKeys.has(keyOf(segs)) });
    }

    const guids = await Promise.all(
      wTabs.map(t => browser.sessions.getTabValue(t.id, SYNC_TAB_KEY).catch(() => undefined))
    );
    const candidates = [];
    wTabs.forEach((t, i) => {
      const g = inGroup(t) ? byId.get(t.groupId) : null;
      const segs = g ? splitPath(g.title) : [];
      const pinned = t.pinned && !isPlaceholder(t);
      const syncs =
        pinned || (g && !t.pinned && !isPlaceholder(t) && segs.length && !liveKeys.has(keyOf(segs)));
      if (syncs) {
        candidates.push({ t, segs: pinned ? [] : segs, pinned, guid: guids[i] || null });
      } else if (guids[i] && !isPlaceholder(t)) {
        strays.push({ tabId: t.id, guid: guids[i] });
      }
    });
    const info = new Map(
      (await browser.nestedFolders.getTabInfo(candidates.map(c => c.t.id))).map(i => [i.tabId, i])
    );
    for (const { t, segs, pinned, guid } of candidates) {
      const i = info.get(t.id) || {};
      const url = i.origin || t.url || "";
      if (!SYNCABLE_URL.test(url)) {
        continue; // a new tab that hasn't been to a page yet
      }
      tabs.push({
        tabId: t.id,
        windowId: w.id,
        groupId: t.groupId,
        index: t.index,
        active: t.active,
        segs,
        path: pinned ? PINNED : displayPath(segs),
        pinned,
        url,
        custom: pinned ? "" : i.title || "", // pinned tabs show no custom name
        customKnown: !pinned && info.has(t.id), // false if the tab's name couldn't be read
        title: t.title || url,
        named: !titleIsAddress(t.title, url), // the page has given its title
        loading: t.status === "loading",
        guid,
      });
    }
  }
  return { tabs, strays, groups };
}

async function readBookmarks(rootId, pinnedId = fsync.pinnedId) {
  const [root] = await browser.bookmarks.getSubTree(rootId);
  const items = new Map(); // id -> { guid, segs, path, title, url, parentId }
  const folders = new Map(); // path -> { id, tabs: [ids], subfolders: [names], children: count }
  folders.set("", { id: root.id, tabs: [], subfolders: [], segs: [] });
  const walk = (node, segs) => {
    const here = folders.get(displayPath(segs));
    for (const child of node.children || []) {
      if (child.type === "separator") {
        continue;
      }
      if (!segs.length && child.id === pinnedId) {
        // Pinned Tabs: its bookmarks, in order. Folders in it are ignored.
        const box = { id: child.id, tabs: [], subfolders: [], segs: [], pinned: true };
        folders.set(PINNED, box);
        for (const c of child.children || []) {
          if (c.url) {
            items.set(c.id, { guid: c.id, segs: [], path: PINNED, title: c.title || "", url: c.url, parentId: child.id });
            box.tabs.push(c.id);
          }
        }
        continue;
      }
      if (child.url) {
        if (segs.length) {
          items.set(child.id, {
            guid: child.id,
            segs,
            path: displayPath(segs),
            title: child.title || "",
            url: child.url,
            parentId: node.id,
          });
          here.tabs.push(child.id);
        }
        continue;
      }
      const name = cleanName(child.title);
      const childSegs = [...segs, name];
      const path = displayPath(childSegs);
      if (!folders.has(path)) {
        folders.set(path, { id: child.id, tabs: [], subfolders: [], segs: childSegs });
        here.subfolders.push(name);
      }
      // A second folder with the same name (from two devices) merges into the first.
      walk(child, childSegs);
    }
  };
  walk(root, []);
  return { rootId: root.id, items, folders };
}

async function ensureBookmarkFolder(B, segs) {
  let parent = B.folders.get("");
  for (let i = 1; i <= segs.length; i++) {
    const path = displayPath(segs.slice(0, i));
    let f = B.folders.get(path);
    if (!f) {
      const made = await browser.bookmarks.create({ parentId: parent.id, title: segs[i - 1] });
      f = { id: made.id, tabs: [], subfolders: [], segs: segs.slice(0, i) };
      B.folders.set(path, f);
      fsync.hints?.pushFolders.add(parentPath(segs.slice(0, i)));
      parent.subfolders.push(segs[i - 1]);
    }
    parent = f;
  }
  return parent;
}

// Where a tab's bookmark belongs: Pinned Tabs, or its folder (made if needed).
function bookmarkFolderFor(B, t) {
  return t.path === PINNED ? B.folders.get(PINNED) : ensureBookmarkFolder(B, t.segs);
}

/* ---- Changing the folders ------------------------------------------------ */

async function targetWindow(path, F) {
  const g = path === PINNED ? F.tabs.find(t => t.pinned) : F.groups.find(x => x.path === path);
  if (g) {
    return g.windowId;
  }
  try {
    const w = await browser.windows.getLastFocused({ windowTypes: ["normal"] });
    if (!w.incognito) {
      return w.id;
    }
  } catch (e) {}
  const wins = (await browser.windows.getAll({ windowTypes: ["normal"] })).filter(w => !w.incognito);
  return wins[0]?.id ?? null;
}

async function colorFor(path) {
  const { [COLORS_KEY]: colors = {} } = await browser.storage.sync.get(COLORS_KEY);
  return colors[path] || "grey";
}

// Put tabs into the folder at path in their window. If they're everything in
// the folder they came from, that folder is renamed instead (so a folder
// renamed on another device keeps its colour and icon here).
async function putInFolder(windowId, tabIds, segs, fromGroupId = null) {
  const path = displayPath(segs);
  const groups = await browser.tabGroups.query({ windowId });
  const target = groups.find(g => displayPath(splitPath(g.title)) === path);
  if (target) {
    await browser.tabs.group({ tabIds, groupId: target.id });
  } else {
    let renamed = false;
    if (fromGroupId != null && fromGroupId !== NO_GROUP) {
      const rest = (await browser.tabs.query({ windowId })).filter(
        t => t.groupId === fromGroupId && !isPlaceholder(t) && !tabIds.includes(t.id)
      );
      if (!rest.length) {
        await browser.tabGroups.update(fromGroupId, { title: path });
        renamed = true;
      }
    }
    if (!renamed) {
      const groupId = await browser.tabs.group({ tabIds, createProperties: { windowId } });
      await browser.tabGroups.update(groupId, { title: path, color: await colorFor(path) });
    }
  }
  schedule(windowId);
}

async function openFromBookmarks(windowId, items) {
  const ids = [];
  for (const b of items) {
    let tab;
    try {
      tab = await browser.tabs.create({ windowId, url: b.url, title: b.title || b.url, active: false, discarded: true });
    } catch (e) {
      tab = await browser.tabs.create({ windowId, url: b.url, active: false });
    }
    if (b.path === PINNED) {
      // Pinned after it's made: an unloaded tab can't be made pinned.
      await browser.tabs.update(tab.id, { pinned: true });
    }
    await browser.sessions.setTabValue(tab.id, SYNC_TAB_KEY, b.guid);
    // The bookmark's title is the page's own unless it was marked as a name
    // you gave the tab; only then does it stay once the page loads.
    const custom = b.path !== PINNED && fsync.state.items[b.guid]?.custom;
    await browser.nestedFolders.setTabInfo(tab.id, custom ? { origin: b.url, title: b.title } : { origin: b.url });
    fsync.tabGuids.set(tab.id, b.guid);
    ids.push(tab.id);
  }
  if (ids.length && items[0].path !== PINNED) {
    await putInFolder(windowId, ids, items[0].segs);
  }
}

async function unlinkTab(tabId) {
  fsync.tabGuids.delete(tabId);
  await browser.sessions.removeTabValue(tabId, SYNC_TAB_KEY).catch(() => {});
}

/* ---- One pass ------------------------------------------------------------ */

async function syncPass() {
  const st = fsync.state;
  const { guid: rootId, created, pinnedGuid, pinnedCreated } = await browser.nestedFolders.ensureSyncRoot();
  fsync.pinnedId = pinnedGuid;
  let F = await readFolders();
  let B = await readBookmarks(rootId);
  let changed = false;
  let note = "";
  fsync.hints = { pullTabs: new Set(), pushTabs: new Set(), pullFolders: new Set(), pushFolders: new Set() };
  const pending = new Set(st.pending);
  const deleted = new Set(st.deleted);

  // Tabs that left their folder (or were unpinned, or put in a live folder):
  // their bookmark goes.
  for (const s of F.strays) {
    pending.add(s.guid);
    await unlinkTab(s.tabId);
  }

  // A tab copied with Duplicate Tab, or reopened after closing, carries an
  // old id: it starts afresh.
  const linked = new Set();
  for (const t of F.tabs) {
    if (t.guid && (linked.has(t.guid) || deleted.has(t.guid) || pending.has(t.guid))) {
      await unlinkTab(t.tabId);
      t.guid = null;
    }
    if (t.guid) {
      linked.add(t.guid);
    }
  }

  // Bookmarks gone that this device didn't delete: deleted on another device,
  // or in the Library. If most of them went at once (the folder deleted, or
  // bookmarks restored from a backup), put them back instead of closing tabs.
  let missing = F.tabs.filter(t => t.guid && !B.items.has(t.guid));
  if (pinnedCreated) {
    // Pinned Tabs was just made (it was deleted): pinned tabs start afresh.
    for (const t of missing.filter(x => x.pinned)) {
      await unlinkTab(t.tabId);
      linked.delete(t.guid);
      t.guid = null;
    }
    missing = missing.filter(t => t.guid);
  }
  if (created || (missing.length >= 3 && missing.length > linked.size / 2)) {
    for (const t of missing) {
      await unlinkTab(t.tabId);
      linked.delete(t.guid);
      t.guid = null;
    }
    st.items = {};
    if (missing.length) {
      note = "The Nested Folders bookmarks went missing, so they were made again from your folders.";
    }
  } else {
    for (const t of missing) {
      await unlinkTab(t.tabId);
      if (t.active) {
        // Don't close the page you're on: it just leaves its folder (or
        // stays pinned, no longer synced).
        if (!t.pinned) {
          await browser.tabs.ungroup([t.tabId]);
        }
      } else {
        await browser.tabs.remove(t.tabId);
      }
      delete st.items[t.guid];
      linked.delete(t.guid);
      deleted.add(t.guid); // reopened with Cmd+Shift+T, it starts afresh
      changed = true;
    }
    F.tabs = F.tabs.filter(t => !missing.includes(t));
  }

  // Tabs closed here: delete their bookmarks.
  for (const guid of pending) {
    if (B.items.has(guid) && !linked.has(guid)) {
      await browser.bookmarks.remove(guid).catch(() => {});
      B.items.delete(guid);
      deleted.add(guid);
      changed = true;
    }
    delete st.items[guid];
  }
  st.pending = [];

  // Tabs not linked yet: the same page in the same folder links to an
  // existing bookmark (the first time two devices meet); otherwise it gets a
  // new one.
  for (const t of F.tabs.filter(x => !x.guid)) {
    if (t.loading && !t.named) {
      continue; // saved once it has loaded and has a title
    }
    const key = looseKey(t.url);
    const match = [...B.items.values()].find(
      b => !linked.has(b.guid) && b.path === t.path && looseKey(b.url) === key
    );
    if (match) {
      t.guid = match.guid;
      const custom = !!st.items[match.guid]?.custom;
      if (custom && !t.custom && t.customKnown) {
        // The tab was opened again without the name it had: give it back.
        await browser.nestedFolders.setTabInfo(t.tabId, { title: match.title });
        t.custom = match.title;
      }
      st.items[match.guid] = { path: match.path, title: match.title, url: match.url, custom };
    } else {
      const folder = await bookmarkFolderFor(B, t);
      const title = t.custom || t.title;
      const made = await browser.bookmarks.create({
        parentId: folder.id,
        title,
        url: t.url,
        index: folder.tabs.length, // tabs before subfolders
      });
      folder.tabs.push(made.id);
      fsync.hints.pushTabs.add(t.path);
      t.guid = made.id;
      B.items.set(made.id, { guid: made.id, segs: t.segs, path: t.path, title, url: t.url, parentId: folder.id });
      st.items[made.id] = { path: t.path, title, url: t.url, custom: !!t.custom };
      changed = true;
    }
    linked.add(t.guid);
    fsync.tabGuids.set(t.tabId, t.guid);
    await browser.sessions.setTabValue(t.tabId, SYNC_TAB_KEY, t.guid);
  }

  // Bookmarks with no tab here: added on another device, or their window was
  // closed. Open them, unloaded, in their folder. A copy of a page that's
  // already linked in the same folder, which this device never saw, is a
  // duplicate from two devices meeting: remove it.
  const toOpen = new Map(); // path -> bookmarks, in order
  for (const [path, folder] of B.folders) {
    for (const id of folder.tabs) {
      const b = B.items.get(id);
      if (!b || linked.has(id) || liveKeys.has(keyOf(b.segs))) {
        continue;
      }
      const key = looseKey(b.url);
      const dupe =
        !st.items[id] &&
        F.tabs.some(t => t.path === path && looseKey(t.url) === key && st.items[t.guid]);
      if (dupe) {
        await browser.bookmarks.remove(id).catch(() => {});
        B.items.delete(id);
        changed = true;
        continue;
      }
      if (!toOpen.has(path)) {
        toOpen.set(path, []);
      }
      toOpen.get(path).push(b);
    }
  }
  for (const [path, list] of toOpen) {
    const windowId = await targetWindow(path, F);
    if (windowId == null) {
      continue;
    }
    fsync.hints.pullTabs.add(path);
    if (path !== PINNED && !F.groups.some(g => g.path === path && g.windowId === windowId)) {
      fsync.hints.pullFolders.add(parentPath(list[0].segs));
    }
    await openFromBookmarks(windowId, list);
    for (const b of list) {
      st.items[b.guid] = { path: b.path, title: b.title, url: b.url, custom: !!st.items[b.guid]?.custom };
      linked.add(b.guid);
    }
    changed = true;
  }

  // Names, original pages and folders, for tabs on both sides.
  const moves = new Map(); // "window|group|path" -> { windowId, groupId, segs, path, fromPinned, tabIds }
  for (const t of F.tabs) {
    const b = t.guid && B.items.get(t.guid);
    if (!b) {
      continue;
    }
    const base = st.items[t.guid] || { path: b.path, title: b.title, url: b.url };

    if (t.path !== b.path) {
      if (b.path === base.path) {
        const folder = await bookmarkFolderFor(B, t);
        await browser.bookmarks.move(t.guid, { parentId: folder.id, index: folder.tabs.length });
        folder.tabs.push(t.guid);
        fsync.hints.pushTabs.add(t.path);
        changed = true;
      } else {
        const k = `${t.windowId}|${t.groupId}|${b.path}`;
        if (!moves.has(k)) {
          moves.set(k, { windowId: t.windowId, groupId: t.groupId, segs: b.segs, path: b.path, fromPinned: t.pinned, tabIds: [] });
        }
        moves.get(k).tabIds.push(t.tabId);
        fsync.hints.pullTabs.add(b.path);
      }
    }

    if (t.url !== b.url) {
      if (b.url === base.url) {
        await browser.bookmarks.update(t.guid, { url: t.url });
      } else {
        await browser.nestedFolders.setTabInfo(t.tabId, { origin: b.url });
      }
      changed = true;
    }

    // A cleared name gives way to the page's own title.
    const cleared = base.custom && t.customKnown && !t.custom && t.named;
    const localTitle = t.custom || (cleared ? t.title : base.title);
    if (b.title !== base.title) {
      if (!t.pinned && t.custom !== b.title) {
        await browser.nestedFolders.setTabInfo(t.tabId, { title: b.title });
        changed = true;
      }
    } else if (localTitle !== b.title) {
      await browser.bookmarks.update(t.guid, { title: localTitle });
      changed = true;
    } else if (!t.custom && t.named && titleIsAddress(b.title, b.url)) {
      // Saved before the page had a title: use the title now.
      await browser.bookmarks.update(t.guid, { title: t.title });
      changed = true;
    }
  }
  for (const m of moves.values()) {
    if (m.path === PINNED) {
      // Pinned on another device.
      for (const id of m.tabIds) {
        await browser.tabs.update(id, { pinned: true });
      }
    } else {
      if (m.fromPinned) {
        // Unpinned on another device, into a folder.
        for (const id of m.tabIds) {
          await browser.tabs.update(id, { pinned: false });
        }
      }
      await putInFolder(m.windowId, m.tabIds, m.segs, m.fromPinned ? null : m.groupId);
    }
    changed = true;
  }

  // Order, from a fresh look at both sides.
  if (await syncOrder(rootId)) {
    changed = true;
  }

  // Colours, then tidy away bookmark folders left empty.
  F = await readFolders();
  B = await readBookmarks(rootId);
  if (await syncColors(F, B)) {
    changed = true;
  }
  if (await pruneEmptyFolders(B)) {
    changed = true;
    B = await readBookmarks(rootId);
  }

  // What both sides now agree on.
  for (const t of F.tabs) {
    const b = t.guid && B.items.get(t.guid);
    if (b) {
      const custom = t.customKnown ? !!t.custom : !!st.items[t.guid]?.custom;
      st.items[t.guid] = { path: b.path, title: b.title, url: b.url, custom };
      fsync.tabGuids.set(t.tabId, t.guid);
    }
  }
  for (const id of Object.keys(st.items)) {
    if (!B.items.has(id)) {
      delete st.items[id];
    }
  }
  st.order = {};
  st.folders = {};
  for (const [path, folder] of B.folders) {
    st.order[path] = folder.tabs.filter(id => B.items.has(id));
    st.folders[path] = [...folder.subfolders];
  }
  st.deleted = [...deleted];
  await saveSyncState();
  return { changed, note, tabs: F.tabs.filter(t => t.guid).length };
}

// Tabs within each folder, and folders within each parent. Whichever side
// moved things since the last pass wins; if both did, this device does.
async function syncOrder(rootId) {
  const st = fsync.state;
  const F = await readFolders();
  const B = await readBookmarks(rootId);
  let changed = false;
  const hints = fsync.hints;
  // Items both sides already had decide it; for ones added this pass, the
  // side they came from does.
  const pick = (local, remote, base, pulled, pushed) => {
    const common = new Set(base.filter(x => local.includes(x) && remote.includes(x)));
    const only = list => list.filter(x => common.has(x));
    if (!sameList(only(local), only(base))) {
      return "push";
    }
    if (!sameList(only(remote), only(base))) {
      return "pull";
    }
    if (pulled || !base.length) {
      return "pull";
    }
    return pushed ? "push" : null;
  };

  // Tabs in a folder.
  const byPath = new Map();
  for (const t of F.tabs) {
    if (t.guid && B.items.has(t.guid)) {
      if (!byPath.has(t.path)) {
        byPath.set(t.path, []);
      }
      byPath.get(t.path).push(t);
    }
  }
  for (const [path, tabs] of byPath) {
    const folder = B.folders.get(path);
    if (!folder) {
      continue;
    }
    const local = tabs.map(t => t.guid);
    const remote = folder.tabs.filter(id => local.includes(id));
    const way = pick(local, remote, st.order[path] || [], hints.pullTabs.has(path), hints.pushTabs.has(path));
    if (way === "push" && !sameList(local, remote)) {
      for (let i = 0; i < local.length; i++) {
        await browser.bookmarks.move(local[i], { parentId: folder.id, index: i });
      }
      changed = true;
    } else if (way === "pull" && !sameList(local, remote)) {
      for (const windowId of new Set(tabs.map(t => t.windowId))) {
        const here = tabs.filter(t => t.windowId === windowId);
        const want = remote.filter(id => here.some(t => t.guid === id));
        if (sameList(here.map(t => t.guid), want)) {
          continue;
        }
        const start = Math.min(...here.map(t => t.index));
        const ids = want.map(id => here.find(t => t.guid === id).tabId);
        await browser.tabs.move(ids, { index: start });
        changed = true;
      }
    }
  }

  // Folders in a parent folder (only ones on both sides).
  const localKids = new Map(); // parent path -> [names]
  for (const g of F.groups) {
    if (g.live || !B.folders.has(g.path)) {
      continue;
    }
    const parent = parentPath(g.segs);
    if (!localKids.has(parent)) {
      localKids.set(parent, []);
    }
    localKids.get(parent).push(g.segs[g.segs.length - 1]);
  }
  for (const [parent, names] of localKids) {
    const folder = B.folders.get(parent);
    if (!folder) {
      continue;
    }
    const remote = folder.subfolders.filter(n => names.includes(n));
    const local = names.filter(n => remote.includes(n));
    const way = pick(local, remote, st.folders[parent] || [], hints.pullFolders.has(parent), hints.pushFolders.has(parent));
    if (way === "push" && !sameList(local, remote)) {
      const offset = folder.tabs.length;
      for (let i = 0; i < local.length; i++) {
        const sub = B.folders.get(displayPath([...folder.segs, local[i]]));
        await browser.bookmarks.move(sub.id, { parentId: folder.id, index: offset + i });
      }
      changed = true;
    } else if (way === "pull" && !sameList(local, remote)) {
      // Moving each folder to the end, in order, sorts them; background.js
      // then puts the folders back above the loose tabs in that order.
      for (const name of remote) {
        for (const g of F.groups.filter(x => x.path === displayPath([...folder.segs, name]))) {
          await browser.tabGroups.move(g.id, { index: -1 });
          schedule(g.windowId, 0);
        }
      }
      changed = true;
    }
  }
  return changed;
}

async function syncColors(F, B) {
  const st = fsync.state;
  const { [COLORS_KEY]: remote = {} } = await browser.storage.sync.get(COLORS_KEY);
  const next = { ...remote };
  let changed = false;
  for (const g of F.groups) {
    if (g.live) {
      continue;
    }
    const base = st.colors[g.path];
    const theirs = remote[g.path];
    if (g.color !== base && (theirs === base || theirs === undefined)) {
      next[g.path] = g.color;
    } else if (theirs !== undefined && theirs !== base && g.color !== theirs) {
      await browser.tabGroups.update(g.id, { color: theirs });
      changed = true;
    }
    st.colors[g.path] = next[g.path] ?? g.color;
  }
  // Forget colours of folders that are gone everywhere this device can see.
  for (const path of Object.keys(next)) {
    if (!B.folders.has(path) && !F.groups.some(g => g.path === path)) {
      delete next[path];
      delete st.colors[path];
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(remote)) {
    await browser.storage.sync.set({ [COLORS_KEY]: next });
  }
  return changed;
}

async function pruneEmptyFolders(B) {
  let removed = false;
  // Pinned Tabs stays even when empty.
  const paths = [...B.folders.keys()].filter(p => p && p !== PINNED).sort((a, b) => b.length - a.length);
  const hasTabs = path =>
    [...B.items.values()].some(b => b.path === path || b.path.startsWith(path + " / "));
  for (const path of paths) {
    if (!hasTabs(path)) {
      await browser.bookmarks.removeTree(B.folders.get(path).id).catch(() => {});
      removed = true;
    }
  }
  return removed;
}

/* ---- Settings, folder icons ----------------------------------------------- */

function pickSynced(options = {}) {
  const out = {};
  for (const k of SYNCED_OPTIONS) {
    if (k in options) {
      out[k] = options[k];
    }
  }
  return out;
}

let settingsQueue = Promise.resolve();

function syncSettings() {
  settingsQueue = settingsQueue
    .then(async () => {
      if (!fsync.on || !fsync.state) {
        return;
      }
      const st = fsync.state;
      const local = await browser.storage.local.get(["options", ICONS_KEY]);
      const remote = await browser.storage.sync.get(["options", ICONS_KEY]);
      const sides = [
        ["options", pickSynced(local.options), remote.options],
        [ICONS_KEY, local[ICONS_KEY] || {}, remote[ICONS_KEY]],
      ];
      for (const [key, mine, theirs] of sides) {
        const base = st.settings[key];
        const m = JSON.stringify(mine);
        const t = theirs === undefined ? undefined : JSON.stringify(theirs);
        const b = base === undefined ? undefined : JSON.stringify(base);
        let agreed = mine;
        if (t === undefined || (m !== b && t === b)) {
          if (m !== t) {
            await browser.storage.sync.set({ [key]: mine });
          }
        } else if (t !== m) {
          // Changed on another device (or both, or the first time this
          // device joins): theirs wins.
          agreed = theirs;
          if (key === "options") {
            const { options = {} } = await browser.storage.local.get("options");
            await browser.storage.local.set({ options: { ...options, ...pickSynced(theirs) } });
          } else {
            await browser.storage.local.set({ [key]: theirs });
          }
        }
        st.settings[key] = agreed;
      }
      await saveSyncState();
    })
    .catch(e => console.error("Nested Folders sync:", e));
  return settingsQueue;
}

/* ---- Running ------------------------------------------------------------- */

function scheduleSync(delay = SYNC_DELAY_MS) {
  if (!fsync.on || !fsync.ready) {
    return;
  }
  if (fsync.running) {
    fsync.again = true;
    return;
  }
  clearTimeout(fsync.timer);
  fsync.timer = setTimeout(runSync, delay);
}

async function runSync() {
  if (!fsync.on || fsync.running) {
    return;
  }
  fsync.running = true;
  fsync.again = false;
  try {
    let result;
    let note = "";
    // Opening and moving tabs changes things again; a few passes settle it.
    for (let i = 0; i < 3; i++) {
      result = await syncPass();
      note ||= result.note;
      if (!result.changed) {
        break;
      }
    }
    await setSyncStatus({ state: "ok", tabs: result.tabs, note });
  } catch (e) {
    console.error("Nested Folders sync:", e);
    await setSyncStatus({ state: "error", message: String(e?.message || e) });
  } finally {
    fsync.running = false;
    if (fsync.again) {
      scheduleSync();
    }
  }
}

async function startSync() {
  if (fsync.on) {
    return;
  }
  if (!(await browser.permissions.contains({ permissions: ["bookmarks"] }))) {
    await setSyncStatus({ state: "no-permission" });
    return;
  }
  const { [SYNC_STATE_KEY]: saved } = await browser.storage.local.get(SYNC_STATE_KEY);
  fsync.state = { ...emptyState(), ...(saved || {}) };
  fsync.on = true;
  await setSyncStatus({ state: "starting" });
  browser.bookmarks.onCreated.addListener(onBookmarkEvent);
  browser.bookmarks.onRemoved.addListener(onBookmarkEvent);
  browser.bookmarks.onChanged.addListener(onBookmarkEvent);
  browser.bookmarks.onMoved.addListener(onBookmarkEvent);
  fsync.safety = setInterval(() => scheduleSync(0), SYNC_SAFETY_MS);
  await syncSettings();
  if (!fsync.ready) {
    await browser.nestedFolders.whenSessionRestored();
    fsync.ready = true;
  }
  scheduleSync(2000);
}

async function stopSync() {
  const wasOn = fsync.on;
  fsync.on = false;
  clearTimeout(fsync.timer);
  clearInterval(fsync.safety);
  if (browser.bookmarks) {
    browser.bookmarks.onCreated.removeListener(onBookmarkEvent);
    browser.bookmarks.onRemoved.removeListener(onBookmarkEvent);
    browser.bookmarks.onChanged.removeListener(onBookmarkEvent);
    browser.bookmarks.onMoved.removeListener(onBookmarkEvent);
  }
  if (!wasOn) {
    return;
  }
  // Forget the links, so turning it back on later matches tabs and bookmarks
  // afresh (by folder and page) instead of acting on old ids. The bookmarks
  // stay.
  const tabs = await browser.tabs.query({});
  await Promise.all(tabs.map(t => browser.sessions.removeTabValue(t.id, SYNC_TAB_KEY).catch(() => {})));
  fsync.tabGuids.clear();
  fsync.state = null;
  await browser.storage.local.remove([SYNC_STATE_KEY, SYNC_STATUS_KEY]);
}

function onBookmarkEvent() {
  scheduleSync();
}

async function applySyncOption() {
  const { options = {} } = await browser.storage.local.get("options");
  if (options.syncFolders) {
    await startSync();
  } else {
    await stopSync();
  }
}

// A folder tab or pinned tab closed by you (not by closing its window)
// deletes its bookmark.
browser.tabs.onRemoved.addListener((tabId, info) => {
  const guid = fsync.tabGuids.get(tabId);
  fsync.tabGuids.delete(tabId);
  if (!guid || !fsync.on || info.isWindowClosing) {
    return;
  }
  fsync.state.pending.push(guid);
  saveSyncState().catch(() => {});
  scheduleSync();
});

for (const ev of [browser.tabs.onCreated, browser.tabs.onMoved, browser.tabs.onAttached, browser.tabs.onDetached]) {
  ev.addListener(() => scheduleSync());
}
browser.tabs.onUpdated.addListener((id, change, tab) => {
  // A folder or pinned tab finishing loading may have its first real title to save.
  if ("groupId" in change || "pinned" in change || (change.status === "complete" && (inGroup(tab) || tab.pinned))) {
    scheduleSync();
  }
});
for (const ev of [browser.tabGroups.onCreated, browser.tabGroups.onUpdated, browser.tabGroups.onMoved, browser.tabGroups.onRemoved]) {
  ev.addListener(() => scheduleSync());
}
browser.nestedFolders.onTabInfoChanged.addListener(() => scheduleSync());

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.options) {
    const before = changes.options.oldValue?.syncFolders;
    const after = changes.options.newValue?.syncFolders;
    if (!!before !== !!after) {
      applySyncOption().catch(e => console.error("Nested Folders sync:", e));
      return;
    }
  }
  if (!fsync.on) {
    return;
  }
  if ((area === "local" && (changes.options || changes[ICONS_KEY])) || (area === "sync" && (changes.options || changes[ICONS_KEY]))) {
    syncSettings();
  }
  if (area === "sync" && changes[COLORS_KEY]) {
    scheduleSync();
  }
  if (area === "local" && changes.liveFolders) {
    scheduleSync();
  }
});

browser.permissions.onRemoved.addListener(p => {
  if ((p.permissions || []).includes("bookmarks") && fsync.on) {
    stopSync().then(() => setSyncStatus({ state: "no-permission" }));
  }
});

async function startFolderSync() {
  try {
    await applySyncOption();
  } catch (e) {
    console.error("Nested Folders sync:", e);
  }
}
