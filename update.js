/* Nested Folders: installing new builds automatically.
 *
 * build.sh records where it writes the package (build-info.json, inside the
 * package). Once a minute this asks the privileged part to look at that file;
 * if it's a newer build of this add-on, Firefox installs it and the add-on
 * restarts on the new version. Turn it off on the settings page.
 *
 * A release build (build.sh release) has no build-info.json, so none of this
 * runs; Firefox updates it from the manifest's update_url instead.
 *
 * Stored in storage.local:
 *   autoUpdate     true unless turned off
 *   updateStatus   the last check: { status, version?, message?, path, checkedAt }
 *   lastRunVersion the version that last started, to notice an update
 */
"use strict";

const UPDATE_ALARM = "local-update";

async function buildInfo() {
  try {
    const response = await fetch(browser.runtime.getURL("build-info.json"));
    return await response.json();
  } catch (e) {
    return null; // Packaged by hand, without build.sh.
  }
}

async function checkForUpdate({ force = false } = {}) {
  const { autoUpdate = true } = await browser.storage.local.get("autoUpdate");
  if (!autoUpdate && !force) {
    return null;
  }
  const info = await buildInfo();
  let result;
  if (!info?.path) {
    result = { status: "no-source" };
  } else {
    try {
      result = await browser.nestedFolders.checkLocalUpdate(info.path);
    } catch (e) {
      result = { status: "error", message: e.message };
    }
  }
  const updateStatus = { ...result, path: info?.path || "", checkedAt: Date.now() };
  await browser.storage.local.set({ updateStatus });
  return updateStatus;
}

browser.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === UPDATE_ALARM) {
    checkForUpdate();
  }
});

browser.runtime.onMessage.addListener(message => {
  if (message?.type === "update-check-now") {
    return checkForUpdate({ force: true });
  }
  return undefined;
});

(async () => {
  // Note an update that just happened, for the settings page.
  const version = browser.runtime.getManifest().version;
  const { lastRunVersion } = await browser.storage.local.get("lastRunVersion");
  if (lastRunVersion && lastRunVersion !== version) {
    await browser.storage.local.set({
      lastUpdate: { from: lastRunVersion, to: version, at: Date.now() },
    });
  }
  await browser.storage.local.set({ lastRunVersion: version });

  // Only a build made on this computer by build.sh has a file to watch. A
  // release build is updated by Firefox itself (see README).
  if (await buildInfo()) {
    browser.alarms.create(UPDATE_ALARM, { periodInMinutes: 1 });
    setTimeout(() => checkForUpdate(), 15000);
  } else {
    browser.alarms.clear(UPDATE_ALARM);
  }
})();

// Show the setup checklist after a first install.
browser.runtime.onInstalled.addListener(({ reason, temporary }) => {
  if (reason === "install" && !temporary) {
    browser.tabs.create({ url: browser.runtime.getURL("setup.html") });
  }
});
