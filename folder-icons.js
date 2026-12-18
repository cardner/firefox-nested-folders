/* Nested Folders: custom folder icons.
 *
 * The icon picked for each folder is stored by the folder's path, in
 * storage.local as folderIcons: { "Work / Design": "briefcase", ... }, using
 * names from icons.js. This sends the matching SVGs to the privileged part,
 * which draws them, and keeps each choice with its folder when the folder is
 * renamed or moved (which is a rename too). Renaming a folder doesn't move
 * its subfolders (see background.js), so their icons stay where they are.
 */
"use strict";

const ICONS_KEY = "folderIcons";
const groupPaths = new Map(); // group id -> its path, as last seen
const normalPath = title => displayPath(splitPath(title));

async function pushFolderIcons() {
  const { [ICONS_KEY]: chosen = {} } = await browser.storage.local.get(ICONS_KEY);
  const icons = [];
  for (const [path, name] of Object.entries(chosen)) {
    const svg = FOLDER_ICON_SVG(name);
    if (svg) {
      icons.push({ path, icon: "data:image/svg+xml," + encodeURIComponent(svg) });
    }
  }
  await browser.nestedFolders.setFolderIcons(icons);
}

// One rename at a time, so quick renames (typing a new name) don't race.
let iconMoves = Promise.resolve();

function moveIcons(from, to) {
  iconMoves = iconMoves
    .then(async () => {
      const { [ICONS_KEY]: chosen = {} } = await browser.storage.local.get(ICONS_KEY);
      if (!(from in chosen)) {
        return;
      }
      // The renamed folder's icon wins over one already saved for the new path.
      chosen[to] = chosen[from];
      delete chosen[from];
      await browser.storage.local.set({ [ICONS_KEY]: chosen });
    })
    .catch(e => console.error("Nested Folders icons:", e));
}

function noteGroup(group) {
  const path = normalPath(group.title);
  const before = groupPaths.get(group.id);
  groupPaths.set(group.id, path);
  if (before && path && before !== path) {
    moveIcons(before, path);
  }
}

browser.tabGroups.onCreated.addListener(noteGroup);
browser.tabGroups.onUpdated.addListener(noteGroup);
browser.tabGroups.onRemoved.addListener(group => groupPaths.delete(group.id));

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[ICONS_KEY]) {
    pushFolderIcons().catch(e => console.error("Nested Folders icons:", e));
  }
});

async function startFolderIcons() {
  for (const group of await browser.tabGroups.query({})) {
    groupPaths.set(group.id, normalPath(group.title));
  }
  await pushFolderIcons();
}
