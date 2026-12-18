"use strict";
// Open the results page from the toolbar button, and once right after install.
const openResults = () => browser.tabs.create({ url: browser.runtime.getURL("results.html") });
browser.browserAction.onClicked.addListener(openResults);
browser.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") {
    openResults();
  }
});
