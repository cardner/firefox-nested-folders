/* Nested Folders: privileged part.
 *
 * Runs in Firefox's own (chrome) process. It only decorates the built-in
 * vertical tab strip; the tab order and placeholder tabs are handled by
 * background.js through the public tabs and tabGroups APIs.
 *
 * For every tab group whose name is a path such as "Work / Design" it:
 *   - shows only the last part of the name ("Design") in the sidebar,
 *   - sets --zs-depth so the folder and its tabs are indented one level per
 *     part, and
 *   - hides the folder when any folder above it is collapsed.
 *
 * For tabs inside folders (class TabPages) it also:
 *   - lets you rename them (double-click the title, or right-click),
 *   - remembers the page each tab was saved with and, once you browse away,
 *     marks the tab and turns its icon into a "go back" button, and
 *   - makes Cmd+W collapse the tab's folder instead of closing the tab.
 *
 * Each of these can be turned off on the settings page (see OPTIONS).
 *
 * It also draws each folder's custom icon, if one was picked (the library is
 * icons.js; background.js sends the chosen icons with setFolderIcons), and
 * adds "Change Icon…" to Firefox's folder panel.
 */
"use strict";

/* global ExtensionAPI, Services, Components */

// Firefox runs this file without the web's URL class; bring it in.
if (typeof URL === "undefined" || typeof URLSearchParams === "undefined") {
  Cu.importGlobalProperties(["URL", "URLSearchParams"]);
}

const SEP = "/";
const PLACEHOLDER_ATTR = "nested-folders-placeholder";
const PLACEHOLDER_HIDER = "nested-folders-placeholder";
const EVENTS = [
  "TabGroupCreate",
  "TabGroupRemoved",
  "TabGroupUpdate",
  "TabGroupCollapse",
  "TabGroupExpand",
  "TabGroupMoved",
  "TabGrouped",
  "TabUngrouped",
  "TabMove",
  "TabOpen",
  "TabClose",
  "TabSelect",
  "TabShow",
  "TabHide",
  "SSTabRestoring",
];

// Saved with each tab by Firefox's session store, so they survive restarts.
const ORIGIN_KEY = "nestedFolders.origin";
const TITLE_KEY = "nestedFolders.title";
// Pages that are just "nothing yet", never a tab's original page.
const BLANK_RE = /^about:(blank|newtab|home|privatebrowsing)$/;

// A "go back" arrow: a hook pointing left. Drawn for this add-on.
const BACK_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'>" +
      "<path d='M6 2.75 2.5 6.25 6 9.75'/>" +
      "<path d='M3 6.25h6.25a3.75 3.75 0 0 1 0 7.5H7.5'/>" +
      "</svg>"
  );

// A pull-request glyph: two commits joined by a branch line, and an arrow
// into the third. Drawn for this add-on.
const PR_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'>" +
      "<path d='M4 1.25a2.25 2.25 0 1 0 0 4.5a2.25 2.25 0 1 0 0-4.5Z'/>" +
      "<path d='M4 10.25a2.25 2.25 0 1 0 0 4.5a2.25 2.25 0 1 0 0-4.5Z'/>" +
      "<path d='M12 10.25a2.25 2.25 0 1 0 0 4.5a2.25 2.25 0 1 0 0-4.5Z'/>" +
      "<path d='M3.25 5.5h1.5v5h-1.5Z'/>" +
      "<path d='M11.25 10.5V6.75c0-.69-.56-1.25-1.25-1.25H8.75V7.25L6 4.5L8.75 1.75V3.5H10a3.25 3.25 0 0 1 3.25 3.25V10.5Z'/>" +
      "</svg>"
  );

// A ticket: a card with a notch in each side and a perforated line across
// it. Drawn for this add-on. Jira live folders get it.
const TICKET_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'>" +
      "<path fill-rule='evenodd' d='M2 3.5h12a1 1 0 0 1 1 1v2a1.5 1.5 0 0 0 0 3v2a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1v-2a1.5 1.5 0 0 0 0-3v-2a1 1 0 0 1 1-1ZM10.25 5v1.5h1.25V5ZM10.25 7.25v1.5h1.25v-1.5ZM10.25 9.5V11h1.25V9.5Z'/>" +
      "</svg>"
  );

// The GitHub mark, from GitHub's Octicons set (MIT licence): "mark-github", 16px.
const GITHUB_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'>" +
      "<path d='M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z'/>" +
      "</svg>"
  );

// Jira's logo: Atlassian's one-colour Jira logomark, 16px.
const JIRA_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'>" +
      "<path d='M12 0C14.2091 0 16 1.79086 16 4V12C16 14.2091 14.2091 16 12 16H4C1.79086 16 0 14.2091 0 12V4C0 1.79086 1.79086 0 4 0H12ZM2.71973 8.00391C2.71985 9.26623 3.71662 10.1279 5.10547 10.1279H6.02637V11.0674C6.02637 12.4838 6.85675 13.5 8.09473 13.5V8.4502C8.09473 8.18845 7.92852 8.00391 7.67188 8.00391H2.71973ZM5.16602 5.50977C5.16613 6.772 6.16209 7.61901 7.55078 7.61914H8.47168V8.55762C8.47168 9.97403 9.31768 10.9902 10.5557 10.9902V5.94043C10.5556 5.67881 10.3738 5.50977 10.1172 5.50977H5.16602ZM7.62695 3C7.62695 4.2624 8.62291 5.1249 10.0117 5.125H10.9326V6.04883C10.9328 7.46494 11.7633 8.48034 13.001 8.48047V3.43066C13.0008 3.18455 12.8346 3 12.5781 3H7.62695Z'/>" +
      "</svg>"
  );

const CSS = `
@-moz-document url("chrome://browser/content/browser.xhtml") {
/* Indent each folder one step per level, and its tabs one step further. */
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth] > .tab-group-label-container {
  margin-inline-start: calc(var(--zs-depth, 0) * var(--zs-nest-indent, 14px)) !important;
}
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth] > :is(.tabbrowser-tab, tab-split-view-wrapper) {
  margin-inline-start: calc((var(--zs-depth, 0) + 1) * var(--zs-nest-indent, 14px)) !important;
}

/* ---- Opening and closing folders ------------------------------------------
   Firefox removes a closed folder's tabs from the layout at once
   (display: none), which can't be animated, and Firefox 163 can't animate to
   or from an automatic height. So in the expanded sidebar, folder rows and
   the tabs inside folders get a fixed height, measured from rows that never
   fold (a top-level folder and a loose tab; see WindowDecorator.measure), and
   closing a folder shrinks them to nothing instead.

   Closing fades the contents out quickly while the space closes; opening
   makes room first and fades the contents in as it does. A folder inside a
   collapsed folder folds the same way, so a whole branch closes together.
   Like Firefox's own collapsed groups, the selected tab stays visible.

   Timing: set --nf-fold-duration and --nf-fold-ease in theme.css :root to
   change them. */
#tabbrowser-tabs {
  --nf-d: var(--nf-fold-duration, 380ms);
  --nf-e: var(--nf-fold-ease, cubic-bezier(0.4, 0, 0.2, 1));
}
/* Open */
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth] > .tabbrowser-tab {
  height: var(--nf-tab-h, calc(var(--zs-tab-height, 36px) + 2px)) !important;
  transition:
    height var(--nf-d) var(--nf-e),
    min-height var(--nf-d) var(--nf-e),
    padding var(--nf-d) var(--nf-e),
    opacity calc(var(--nf-d) * 0.6) ease-out calc(var(--nf-d) * 0.35),
    translate var(--nf-d) var(--nf-e),
    visibility 0s,
    var(--tab-dragover-transition, transform 200ms ease) !important; /* Firefox's own, for dragging tabs */
}
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth]:not([zs-depth="0"]) > .tab-group-label-container {
  max-height: var(--nf-row-h, 48px);
  transition:
    max-height var(--nf-d) var(--nf-e),
    margin var(--nf-d) var(--nf-e),
    padding var(--nf-d) var(--nf-e),
    opacity calc(var(--nf-d) * 0.6) ease-out calc(var(--nf-d) * 0.35),
    translate var(--nf-d) var(--nf-e),
    visibility 0s !important;
}
/* Closed: the same tabs Firefox would hide (all but the selected one), and
   everything in a folder inside a closed folder. */
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth][collapsed] > .tabbrowser-tab:not([visuallyselected], [multiselected]),
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-hidden] > .tabbrowser-tab:not([visuallyselected], [multiselected]) {
  display: grid !important; /* keep it in the layout so it can shrink */
  height: 0 !important;
  min-height: 0 !important;
  padding-block: 0 !important;
  opacity: 0 !important;
  translate: 0 -4px !important;
  pointer-events: none !important;
  visibility: hidden !important;
  transition:
    height var(--nf-d) var(--nf-e),
    min-height var(--nf-d) var(--nf-e),
    padding var(--nf-d) var(--nf-e),
    opacity calc(var(--nf-d) * 0.45) ease-in,
    translate var(--nf-d) var(--nf-e),
    visibility 0s linear var(--nf-d), /* hide for real once it's shrunk */
    var(--tab-dragover-transition, transform 200ms ease) !important;
}
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-hidden] > .tab-group-label-container {
  max-height: 0 !important;
  margin-block: 0 !important;
  padding-block: 0 !important;
  opacity: 0 !important;
  translate: 0 -4px !important;
  overflow: clip !important;
  pointer-events: none !important;
  visibility: hidden !important;
  transition:
    max-height var(--nf-d) var(--nf-e),
    margin var(--nf-d) var(--nf-e),
    padding var(--nf-d) var(--nf-e),
    opacity calc(var(--nf-d) * 0.45) ease-in,
    translate var(--nf-d) var(--nf-e),
    visibility 0s linear var(--nf-d) !important;
}
@media (prefers-reduced-motion: reduce) {
  #tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth] > .tabbrowser-tab,
  #tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth][collapsed] > .tabbrowser-tab:not([visuallyselected], [multiselected]),
  #tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-hidden] > .tabbrowser-tab:not([visuallyselected], [multiselected]),
  #tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-depth] > .tab-group-label-container,
  #tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-hidden] > .tab-group-label-container {
    transition: none !important;
  }
}
/* Everywhere else (collapsed sidebar, horizontal tabs), just hide it. */
#tabbrowser-tabs:not([orient="vertical"][expanded]) tab-group[zs-hidden] > .tab-group-label-container,
#tabbrowser-tabs:not([orient="vertical"][expanded]) tab-group[zs-hidden] > .tabbrowser-tab:not([visuallyselected], [multiselected]),
#tabbrowser-tabs tab-group[zs-hidden] > .tab-group-overflow-count-container,
#tabbrowser-tabs tab-group[zs-hidden] > tab-split-view-wrapper:not([hasactivetab]) {
  display: none !important;
}

/* A folder named "GitHub" gets the GitHub mark, and one named "Jira" the Jira
   logo. Live folders get a
   pull-request icon (a ticket for Jira ones), and turn it red when their last
   refresh failed (details on the add-on's settings page). */
#tabbrowser-tabs tab-group[zs-github] {
  --zs-folder-icon-open: url("${GITHUB_ICON}");
  --zs-folder-icon-closed: url("${GITHUB_ICON}");
}
#tabbrowser-tabs tab-group[zs-jira] {
  --zs-folder-icon-open: url("${JIRA_ICON}");
  --zs-folder-icon-closed: url("${JIRA_ICON}");
}
#tabbrowser-tabs tab-group[zs-live] {
  --zs-folder-icon-open: url("${PR_ICON}");
  --zs-folder-icon-closed: url("${PR_ICON}");
}
#tabbrowser-tabs tab-group[zs-live="jira"] {
  --zs-folder-icon-open: url("${TICKET_ICON}");
  --zs-folder-icon-closed: url("${TICKET_ICON}");
}
#tabbrowser-tabs[orient="vertical"][expanded] tab-group[zs-live-error] .tab-group-label-hover-highlight::before {
  background-color: light-dark(#c4314b, #ff7a8a) !important;
}

/* Renaming a tab: a text box takes the title's place. */
.tabbrowser-tab[zs-renaming] .tab-label-container,
.tabbrowser-tab[zs-renaming] .tab-close-button {
  display: none !important;
}
.zs-rename-input {
  flex: 1;
  min-width: 0;
  margin: 0 6px 0 0;
  padding: 3px 6px;
  font: inherit;
  color: inherit;
  background: light-dark(rgb(255 255 255 / 0.9), rgb(0 0 0 / 0.3));
  border: 1px solid var(--focus-outline-color, AccentColor);
  border-radius: 6px;
  outline: none;
}
.zs-rename-input::placeholder {
  color: inherit;
  opacity: 0.5;
}

/* Browsed away from the tab's original page: a faint "/" before the title,
   and on hover the icon becomes a "go back" button. Not in the icon-only
   sidebar, where the whole tab is its icon. */
#tabbrowser-tabs:is(:not([orient="vertical"]), [expanded]) .tabbrowser-tab[zs-changed] .tab-label::before {
  content: "/";
  margin-inline-end: 0.4em;
  opacity: 0.45;
}
#tabbrowser-tabs:is(:not([orient="vertical"]), [expanded]) .tabbrowser-tab[zs-changed] .tab-icon-stack {
  position: relative;
  cursor: pointer;
}
#tabbrowser-tabs:is(:not([orient="vertical"]), [expanded]) .tabbrowser-tab[zs-changed] .tab-icon-stack:hover::after {
  content: "";
  position: absolute;
  inset: -3px;
  border-radius: 5px;
  background: currentColor;
  opacity: 0.14;
  pointer-events: none;
}
#tabbrowser-tabs:is(:not([orient="vertical"]), [expanded]) .tabbrowser-tab[zs-changed] .tab-icon-stack:hover > * {
  opacity: 0 !important;
}
#tabbrowser-tabs:is(:not([orient="vertical"]), [expanded]) .tabbrowser-tab[zs-changed] .tab-icon-stack:hover::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 1;
  background-color: currentColor;
  mask: url("${BACK_ICON}") center / 16px no-repeat;
  pointer-events: none;
}

/* Upcoming meetings from Google Calendar, under the pinned tabs */
#nf-meetings {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 2px 4px;
  /* Take the sidebar's width rather than widening the tab strip to fit the
     text; long titles shorten instead. */
  contain: inline-size;
  min-width: 0;
  box-sizing: border-box;
}
#tabbrowser-tabs:not([expanded]) #nf-meetings {
  display: none;
}
.nf-meeting {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
  padding: 7px 6px 7px 10px;
  border-radius: var(--zs-tab-radius, 8px);
  background: color-mix(in srgb, currentColor 8%, transparent);
}
.nf-meeting[nf-now] {
  background: color-mix(in srgb, var(--color-accent-primary, #7c6cf2) 24%, transparent);
}
/* The icon lines up with the title's first line; the buttons stay centred. */
.nf-meeting-icon {
  flex: none;
  align-self: flex-start;
  margin-top: calc((1lh - 16px) / 2);
  font-size: 12.5px;
  width: 16px;
  height: 16px;
  background-color: currentColor;
  opacity: 0.8;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='3' y='4' width='18' height='18' rx='2'/%3E%3Cpath d='M16 2v4M8 2v4M3 10h18'/%3E%3C/svg%3E") center / contain no-repeat;
}
.nf-meeting[nf-status] .nf-meeting-icon {
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='12' cy='12' r='10'/%3E%3Cpath d='M10 15V9M14 15V9'/%3E%3C/svg%3E");
}
.nf-meeting-text {
  flex: 1;
  align-self: flex-start;
  min-width: 0;
  display: flex;
  flex-direction: column;
  cursor: pointer;
}
.nf-meeting-title {
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nf-meeting-when {
  font-size: 11px;
  opacity: 0.75;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nf-meeting-button {
  flex: none;
  appearance: none;
  border: none;
  border-radius: 6px;
  padding: 4px 10px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  color: var(--button-text-color-primary, #fff);
  background: var(--color-accent-primary, #0061e0);
}
.nf-meeting-button:hover {
  filter: brightness(1.1);
}
.nf-meeting-close {
  flex: none;
  appearance: none;
  border: none;
  background: transparent;
  color: inherit;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 4px;
  font-size: 15px;
  line-height: 1;
  opacity: 0.6;
  cursor: pointer;
  display: none;
}
.nf-meeting:hover .nf-meeting-close {
  display: block;
}
.nf-meeting-close:hover {
  opacity: 1 !important;
  background: color-mix(in srgb, currentColor 12%, transparent);
}
} /* @-moz-document */
`;

function splitPath(label) {
  return String(label || "")
    .split(SEP)
    .map(s => s.trim())
    .filter(Boolean);
}
const keyOf = segs => segs.join("\u0000");

function setAttr(el, name, value) {
  if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}


/* ---- Requests with the browser's sign-in, for live folders --------------
   An add-on's own fetch() is a cross-site request, so Firefox holds back the
   site's sign-in cookies. This makes the request as the site itself, the way
   one of its own pages would, so the cookies go along. It only makes GET
   requests, and only to:
     - https://github.com, and
     - the Jira sites of your Jira live folders, under /rest/api/ only, without
       following redirects (a redirect there means you're signed out). */
const MAX_BYTES = 5 * 1024 * 1024;
// Hosts of the Jira sites live folders use (set by setLiveFolders).
let jiraHosts = new Set();

function signedInRequestAllowed(uri) {
  if (uri.scheme !== "https") {
    return false;
  }
  if (uri.host === "github.com") {
    return true;
  }
  return jiraHosts.has(uri.host) && uri.port === -1 && uri.filePath.startsWith("/rest/api/");
}

function fetchSignedIn(url, headers = {}) {
  let uri;
  try {
    uri = Services.io.newURI(url);
  } catch (e) {
    return Promise.reject(new Error("Not a web address."));
  }
  if (!signedInRequestAllowed(uri)) {
    return Promise.reject(
      new Error("Only https://github.com/ and your Jira live folders' sites can be requested.")
    );
  }
  const { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");
  const Ci = Components.interfaces;
  const principal = Services.scriptSecurityManager.createContentPrincipal(uri, {});
  const channel = NetUtil.newChannel({
    uri,
    loadingPrincipal: principal,
    triggeringPrincipal: principal,
    securityFlags:
      Ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL |
      Ci.nsILoadInfo.SEC_COOKIES_INCLUDE,
    contentPolicyType: Ci.nsIContentPolicy.TYPE_SAVEAS_DOWNLOAD,
  }).QueryInterface(Ci.nsIHttpChannel);
  for (const [name, value] of Object.entries(headers || {})) {
    channel.setRequestHeader(name, String(value), false);
  }
  channel.loadFlags |= Ci.nsIRequest.LOAD_BYPASS_CACHE;
  if (uri.host !== "github.com") {
    // Hand back a redirect (to a sign-in page) rather than following it.
    channel.redirectionLimit = 0;
  }

  return new Promise((resolve, reject) => {
    NetUtil.asyncFetch(channel, (stream, result, request) => {
      try {
        const http = request.QueryInterface(Ci.nsIHttpChannel);
        let status = 0;
        try {
          status = http.responseStatus;
        } catch (e) {
          // No response at all (offline, DNS, ...).
        }
        if (!status) {
          reject(new Error(`Couldn't reach ${uri.host}.`));
          return;
        }
        let text = "";
        if (status < 300 || status >= 400) {
          const size = Math.min(stream.available(), MAX_BYTES);
          text = size ? NetUtil.readInputStreamToString(stream, size, { charset: "UTF-8" }) : "";
        }
        // A redirect not followed (Jira) comes back as its 3xx status.
        resolve({ status, url: http.URI.spec, text });
      } catch (e) {
        reject(new Error(`Couldn't read ${uri.host}'s reply.`));
      }
    });
  });
}

/* ---- Tabs inside folders: names, original pages, and Cmd+W -------------- */

// Listeners for onTabInfoChanged (sync.js): told when a folder tab's custom
// name or original page changes, so the change can be synced.
const tabInfoListeners = new Set();
const extensionCommon = () =>
  typeof ExtensionCommon !== "undefined"
    ? ExtensionCommon
    : ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs").ExtensionCommon;
function notifyTabInfo() {
  for (const fire of tabInfoListeners) {
    fire.async();
  }
}

// The bookmark folder that folders are synced through (sync.js). It has a
// fixed id, so every device that turns sync on creates the same folder and
// Firefox Sync merges them instead of making copies.
const SYNC_ROOT_GUID = "nfNestedRoot";
const SYNC_ROOT_TITLE = "Nested Folders";
// Pinned tabs sync through this folder inside the root, also with a fixed id
// so every device shares one.
const SYNC_PINNED_GUID = "nfPinnedTabs";
const SYNC_PINNED_TITLE = "Pinned Tabs";

// The root bookmark folder, and the Pinned Tabs folder inside it, made if
// missing. Says which of them had to be made.
async function ensureSyncRoot() {
  const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
  let created = false;
  if (!(await PlacesUtils.bookmarks.fetch(SYNC_ROOT_GUID))) {
    await PlacesUtils.bookmarks.insert({
      guid: SYNC_ROOT_GUID,
      parentGuid: PlacesUtils.bookmarks.unfiledGuid,
      type: PlacesUtils.bookmarks.TYPE_FOLDER,
      title: SYNC_ROOT_TITLE,
    });
    created = true;
  }
  let pinnedCreated = false;
  const pinned = await PlacesUtils.bookmarks.fetch(SYNC_PINNED_GUID);
  if (!pinned || pinned.parentGuid !== SYNC_ROOT_GUID) {
    if (pinned) {
      // Moved out of Nested Folders (in the Library): put it back.
      await PlacesUtils.bookmarks.update({ guid: SYNC_PINNED_GUID, parentGuid: SYNC_ROOT_GUID, index: 0 });
    } else {
      await PlacesUtils.bookmarks.insert({
        guid: SYNC_PINNED_GUID,
        parentGuid: SYNC_ROOT_GUID,
        index: 0,
        type: PlacesUtils.bookmarks.TYPE_FOLDER,
        title: SYNC_PINNED_TITLE,
      });
      pinnedCreated = true;
    }
  }
  return { guid: SYNC_ROOT_GUID, created, pinnedGuid: SYNC_PINNED_GUID, pinnedCreated };
}

function tabURL(tab) {
  try {
    // Works for unloaded tabs too: Firefox keeps their address.
    return tab.linkedBrowser?.currentURI?.spec || "";
  } catch (e) {
    return "";
  }
}

function isRealPage(url) {
  return !!url && !BLANK_RE.test(url);
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch (e) {
    return "";
  }
}

// The same page, ignoring the #section part and a lone trailing slash.
function samePage(a, b) {
  const norm = u => {
    try {
      const x = new URL(u);
      x.hash = "";
      let out = x.href;
      if (out.endsWith("/") && x.pathname === "/" && !x.search) {
        out = out.slice(0, -1);
      }
      return out;
    } catch (e) {
      return String(u).split("#")[0];
    }
  };
  return norm(a) === norm(b);
}

const XHTML_NS = "http://www.w3.org/1999/xhtml";

/* ---- Installing newer builds from this Mac --------------------------------
   build.sh writes the package to dist/nested-folders.xpi and records that
   path inside the package. background.js asks this function about it once a
   minute. It installs the file only if it is this same add-on (same ID) with
   a newer version, using Firefox's normal installer; anything else is left
   alone. */

// path -> { stamp, result }: skip re-reading a file that hasn't changed.
const localUpdateSeen = new Map();

async function checkLocalUpdate(extension, path) {
  const { AddonManager } = ChromeUtils.importESModule(
    "resource://gre/modules/AddonManager.sys.mjs"
  );
  let file;
  try {
    file = Components.classes["@mozilla.org/file/local;1"].createInstance(
      Components.interfaces.nsIFile
    );
    file.initWithPath(path);
  } catch (e) {
    return { status: "error", message: "That isn't a usable file path." };
  }
  if (!file.exists() || !file.isFile()) {
    return { status: "missing" };
  }
  const stamp = `${file.lastModifiedTime}:${file.fileSize}`;
  const seen = localUpdateSeen.get(path);
  if (seen?.stamp === stamp) {
    return seen.result;
  }
  // Give a build that's still being written a moment to finish.
  if (Date.now() - file.lastModifiedTime < 2000) {
    return { status: "waiting" };
  }

  const remember = result => {
    localUpdateSeen.set(path, { stamp, result });
    return result;
  };
  let install;
  try {
    install = await AddonManager.getInstallForFile(file);
  } catch (e) {
    install = null;
  }
  if (!install || install.state !== AddonManager.STATE_DOWNLOADED || !install.addon) {
    install?.cancel?.();
    return remember({ status: "error", message: "Couldn't read that file as an add-on." });
  }
  if (install.addon.id !== extension.id) {
    install.cancel();
    return remember({ status: "error", message: "That file is a different add-on." });
  }
  const version = install.version;
  if (Services.vc.compare(version, extension.version) <= 0) {
    install.cancel();
    return remember({ status: "current", version });
  }
  // Installing replaces this add-on, so this call won't get to answer;
  // background.js notices the new version when it starts up again.
  remember({ status: "installing", version });
  install.install().catch(e => console.error("Nested Folders: update failed", e));
  return { status: "installing", version };
}

/* ---- Setup checklist -------------------------------------------------------
   The setup checklist reads and, when the user clicks, sets these Firefox
   settings, and nothing else. */
/* ---- Options (from the settings page) ---------------------------------------
   background.js sends them with setOptions whenever they change. They're also
   kept in a Firefox preference, so the right look is applied at startup,
   before the background script has run. */
const OPTIONS_PREF = "extensions.nestedFolders.options";
const DEFAULT_OPTIONS = {
  closeCollapses: true, // Cmd+W collapses a folder tab's folder
  theme: true, // load theme.css
  foldSpeed: "normal", // off | fast | normal | slow
  trackOrigin: true, // mark tabs that browsed away, click the icon to go back
  followTheme: true, // with a Firefox theme on, use its colours instead of Zen's grey
  jumpToFolderTab: true, // opening a page that's saved in a folder goes to that tab
  calendarMeetings: false, // show upcoming Google Calendar meetings under the pinned tabs
  syncFolders: false, // sync folders through bookmarks (sync.js); nothing to do here
};
// "normal" leaves the duration to theme.css (--nf-fold-duration).
const FOLD_SPEEDS = { off: "0ms", fast: "220ms", slow: "600ms" };

function readOptions() {
  try {
    return { ...DEFAULT_OPTIONS, ...JSON.parse(Services.prefs.getStringPref(OPTIONS_PREF, "{}")) };
  } catch (e) {
    return { ...DEFAULT_OPTIONS };
  }
}
let options = readOptions();

const SETUP = {
  // Folders and the look live in the vertical tab sidebar.
  verticalTabs: {
    check: () =>
      Services.prefs.getBoolPref("sidebar.revamp", false) &&
      Services.prefs.getBoolPref("sidebar.verticalTabs", false),
    apply: () => {
      Services.prefs.setBoolPref("sidebar.revamp", true);
      Services.prefs.setBoolPref("sidebar.verticalTabs", true);
    },
  },
  // "Open previous windows and tabs". Without it Firefox drops every tab when
  // it quits, along with folder tabs' names and original pages.
  restoreSession: {
    check: () => Services.prefs.getIntPref("browser.startup.page", 1) === 3,
    apply: () => Services.prefs.setIntPref("browser.startup.page", 3),
  },
};

// A looser match, for "is this page already in a folder?": ignores the
// #section part, trailing slashes, http vs https and a leading "www.".
function pageKey(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      u.hash = "";
      return u.href;
    }
    const path = u.pathname.replace(/\/+$/, "");
    return u.host.replace(/^www\./, "") + path + u.search;
  } catch (e) {
    return "";
  }
}

class TabPages {
  constructor(win, decorator) {
    this.win = win;
    this.gBrowser = win.gBrowser;
    this.container = win.gBrowser.tabContainer;
    this.decorator = decorator;
    this.ss = win.SessionStore;
    // Tabs whose original page was taken from an unloaded tab; the first
    // real load may land on a redirect of it, which becomes the original.
    this.tentative = new WeakSet();
    // Tabs carrying our attributes, so ones that leave a folder are cleaned.
    this.known = new Set();

    this.progress = {
      onLocationChange: (browser, webProgress, request, location) => {
        if (!webProgress?.isTopLevel) {
          return;
        }
        const tab = this.gBrowser.getTabForBrowser(browser);
        if (!tab) {
          return;
        }
        if (this.tentative.has(tab) && isRealPage(location.spec)) {
          this.tentative.delete(tab);
          const origin = this.origin(tab);
          if (origin && hostOf(origin) === hostOf(location.spec) && origin !== location.spec) {
            this.ss.setCustomTabValue(tab, ORIGIN_KEY, location.spec);
            notifyTabInfo();
          }
        }
        decorator.schedule();
      },
    };
    this.gBrowser.addTabsProgressListener(this.progress);

    this.onDblClick = e => this.handleDblClick(e);
    this.onClick = e => this.handleClick(e);
    this.container.addEventListener("dblclick", this.onDblClick, true);
    this.container.addEventListener("click", this.onClick, true);

    this.addMenuItems();
    this.wrapCloseCommand();
  }

  origin(tab) {
    return this.ss.getCustomTabValue(tab, ORIGIN_KEY) || "";
  }

  customTitle(tab) {
    return this.ss.getCustomTabValue(tab, TITLE_KEY) || "";
  }

  isFolderTab(tab) {
    return !!tab?.group && !tab.pinned && !tab.hasAttribute(PLACEHOLDER_ATTR);
  }

  // Tabs whose original page is kept: folder tabs, and pinned tabs (so folder
  // sync saves the page a tab was pinned at, not wherever it has browsed to).
  // Renaming and the "browsed away" marker are for folder tabs only.
  tracksPage(tab) {
    return this.isFolderTab(tab) || (!!tab?.pinned && !tab.hasAttribute(PLACEHOLDER_ATTR));
  }

  // Called once per frame by WindowDecorator.update().
  update() {
    const seen = new Set();
    for (const tab of this.gBrowser.tabs) {
      if (!this.tracksPage(tab)) {
        continue;
      }
      seen.add(tab);
      this.known.add(tab);

      const url = tabURL(tab);
      let origin = this.origin(tab);
      if (!origin && isRealPage(url)) {
        origin = url;
        this.ss.setCustomTabValue(tab, ORIGIN_KEY, url);
        if (!tab.linkedPanel) {
          this.tentative.add(tab);
        }
        notifyTabInfo();
      }
      if (!this.isFolderTab(tab)) {
        // A pinned tab: no marker or custom name (a folder tab that was
        // pinned shows its page's title again).
        tab.removeAttribute("zs-changed");
        if (tab.hasAttribute("zs-renamed")) {
          tab.removeAttribute("zs-renamed");
          this.restorePageTitle(tab);
        }
        continue;
      }
      // Origins are still recorded with tracking off, so turning it back on
      // picks up where it left off.
      tab.toggleAttribute(
        "zs-changed",
        options.trackOrigin && !!origin && isRealPage(url) && !samePage(origin, url)
      );

      const title = this.customTitle(tab);
      if (title) {
        tab.setAttribute("zs-renamed", "");
        this.keepTitle(tab);
      } else if (tab.hasAttribute("zs-renamed")) {
        tab.removeAttribute("zs-renamed");
        this.restorePageTitle(tab);
      }
    }
    // A tab that left its folder (or was unpinned) becomes an ordinary tab
    // again. (Moving it between folders, or pinning it, keeps everything.)
    for (const tab of this.known) {
      if (seen.has(tab)) {
        continue;
      }
      this.known.delete(tab);
      if (tab.isConnected && !tab.closing) {
        this.forget(tab);
      }
    }
  }

  // Firefox rewrites the label whenever the page title changes; put the
  // custom name straight back (this runs before the next paint).
  keepTitle(tab) {
    const title = this.customTitle(tab);
    if (title && tab.getAttribute("label") !== title) {
      tab.setAttribute("label", title);
    }
  }

  restorePageTitle(tab) {
    if (tab.linkedPanel) {
      this.gBrowser.setTabTitle(tab);
      return;
    }
    // Unloaded tab: use the title the session store kept for its page.
    try {
      const state = JSON.parse(this.ss.getTabState(tab));
      const entry = state.entries?.[(state.index || state.entries.length) - 1];
      tab.setAttribute("label", entry?.title || entry?.url || tab.label);
    } catch (e) {
      this.gBrowser.setTabTitle(tab);
    }
  }

  forget(tab) {
    const renamed = !!this.customTitle(tab);
    for (const key of [ORIGIN_KEY, TITLE_KEY]) {
      try {
        this.ss.deleteCustomTabValue(tab, key);
      } catch (e) {
        // Not set.
      }
    }
    tab.removeAttribute("zs-changed");
    tab.removeAttribute("zs-renamed");
    if (renamed) {
      this.restorePageTitle(tab);
    }
  }

  /* -- Renaming -- */

  handleDblClick(e) {
    if (e.button !== 0) {
      return;
    }
    const tab = e.target.closest?.(".tabbrowser-tab");
    if (!this.isFolderTab(tab) || !e.target.closest(".tab-label-container")) {
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    this.startRename(tab);
  }

  startRename(tab) {
    if (tab.hasAttribute("zs-renaming")) {
      return;
    }
    const labelBox = tab.querySelector(".tab-label-container");
    if (!labelBox) {
      return;
    }
    const before = this.customTitle(tab);
    const shown = tab.getAttribute("label") || "";
    const input = this.win.document.createElementNS(XHTML_NS, "input");
    input.className = "zs-rename-input";
    input.value = before || shown;
    input.placeholder = "Leave empty to use the page title";
    input.setAttribute("aria-label", "Tab name");
    // Match the title's text size, which themes often set on the label.
    const labelStyle = this.win.getComputedStyle(tab.querySelector(".tab-label") || labelBox);
    input.style.fontSize = labelStyle.fontSize;
    labelBox.after(input);
    tab.setAttribute("zs-renaming", "");

    let done = false;
    const finish = commit => {
      if (done) {
        return;
      }
      done = true;
      const value = input.value.trim();
      tab.removeAttribute("zs-renaming");
      input.remove();
      if (!commit || (!before && value === shown) || value === before) {
        return;
      }
      if (value) {
        this.ss.setCustomTabValue(tab, TITLE_KEY, value);
      } else {
        this.ss.deleteCustomTabValue(tab, TITLE_KEY);
      }
      this.decorator.schedule();
      notifyTabInfo();
    };

    // Keep the tab strip from treating typing and clicks in the box as tab
    // selection, dragging or keyboard navigation.
    const stop = ev => ev.stopPropagation();
    for (const type of ["mousedown", "mouseup", "click", "dblclick", "dragstart", "keypress", "keyup"]) {
      input.addEventListener(type, stop);
    }
    input.addEventListener("keydown", ev => {
      ev.stopPropagation();
      if (ev.key === "Enter") {
        ev.preventDefault();
        finish(true);
        this.gBrowser.selectedBrowser.focus();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        finish(false);
        this.gBrowser.selectedBrowser.focus();
      }
    });
    input.addEventListener("blur", () => finish(true));
    input.focus();
    input.select();
  }

  /* -- Going back to the original page -- */

  handleClick(e) {
    if (e.button !== 0 || e.shiftKey || e.altKey || e.getModifierState("Accel")) {
      return;
    }
    const stack = e.target.closest?.(".tab-icon-stack");
    const tab = stack?.closest(".tabbrowser-tab");
    if (!tab?.hasAttribute("zs-changed")) {
      return;
    }
    // In the icon-only sidebar the icon is the whole tab: just switch.
    if (this.container.verticalMode && !this.container.hasAttribute("expanded")) {
      return;
    }
    // Leave the mute button alone while it's showing.
    if (
      e.target.classList.contains("tab-icon-overlay") &&
      (tab.soundPlaying || tab.muted || tab.activeMediaBlocked)
    ) {
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    this.goBack(tab);
  }

  goBack(tab) {
    const origin = this.origin(tab);
    if (!origin) {
      return;
    }
    if (!tab.selected) {
      this.gBrowser.selectedTab = tab;
    }
    // Like opening a bookmark: the user asked for this page.
    this.win.openTrustedLinkIn(origin, "current");
  }

  makeCurrentPageOriginal(tab) {
    const url = tabURL(tab);
    if (isRealPage(url)) {
      this.tentative.delete(tab);
      this.ss.setCustomTabValue(tab, ORIGIN_KEY, url);
      this.decorator.schedule();
      notifyTabInfo();
    }
  }

  // From sync.js: another device renamed this tab or changed its original page.
  setInfo(tab, info) {
    if (typeof info.origin === "string" && info.origin) {
      this.tentative.delete(tab);
      this.ss.setCustomTabValue(tab, ORIGIN_KEY, info.origin);
    }
    if (typeof info.title === "string") {
      if (info.title) {
        this.ss.setCustomTabValue(tab, TITLE_KEY, info.title);
      } else {
        try {
          this.ss.deleteCustomTabValue(tab, TITLE_KEY);
        } catch (e) {}
      }
    }
    this.decorator.schedule();
  }

  /* -- Right-click menu items -- */

  addMenuItems() {
    const doc = this.win.document;
    const menu = doc.getElementById("tabContextMenu");
    if (!menu) {
      return;
    }
    const item = (id, label, run) => {
      const el = doc.createXULElement("menuitem");
      el.id = id;
      el.setAttribute("label", label);
      el.addEventListener("command", () => {
        const tab = this.win.TabContextMenu?.contextTab;
        if (tab) {
          run(tab);
        }
      });
      return el;
    };
    this.menuItems = [
      item("nested-folders-rename-tab", "Rename Tab…", tab =>
        // Let the menu close first so the text box keeps focus.
        this.win.setTimeout(() => this.startRename(tab), 0)
      ),
      item("nested-folders-go-back", "Go Back to Original Page", tab => this.goBack(tab)),
      item("nested-folders-set-original", "Make This the Original Page", tab =>
        this.makeCurrentPageOriginal(tab)
      ),
      doc.createXULElement("menuseparator"),
    ];
    this.menuItems.at(-1).id = "nested-folders-tab-separator";
    const anchor = doc.getElementById("context_reloadTab");
    for (const el of this.menuItems) {
      menu.insertBefore(el, anchor?.parentNode === menu ? anchor : null);
    }
    this.onMenuShowing = e => {
      if (e.target !== menu) {
        return;
      }
      const tab = this.win.TabContextMenu?.contextTab;
      const show =
        this.isFolderTab(tab) && this.gBrowser.multiSelectedTabsCount <= 1;
      const changed = show && tab.hasAttribute("zs-changed");
      const [rename, back, setOriginal, sep] = this.menuItems;
      rename.hidden = !show;
      back.hidden = !changed;
      setOriginal.hidden = !changed;
      sep.hidden = !show;
    };
    menu.addEventListener("popupshowing", this.onMenuShowing);
  }

  /* -- Cmd+W collapses the folder -- */

  wrapCloseCommand() {
    const commands = this.win.BrowserCommands;
    if (!commands?.closeTabOrWindow) {
      return;
    }
    const original = commands.closeTabOrWindow;
    const pages = this;
    this.closeOriginal = original;
    this.closeWrapper = function (event) {
      try {
        if (pages.collapseInsteadOfClose()) {
          return undefined;
        }
      } catch (e) {
        console.error("Nested Folders:", e);
      }
      return original.apply(this, arguments);
    };
    commands.closeTabOrWindow = this.closeWrapper;
  }

  collapseInsteadOfClose() {
    const { gBrowser, win } = this;
    if (win.location.href !== "chrome://browser/content/browser.xhtml") {
      return false;
    }
    if (!options.closeCollapses) {
      return false;
    }
    const tab = gBrowser.selectedTab;
    if (gBrowser.multiSelectedTabsCount > 0 || tab.splitview || !this.isFolderTab(tab)) {
      return false;
    }
    const group = tab.group;
    // Leave the folder and every folder inside it.
    const segs = splitPath(group.label);
    const inside = this.decorator.groups().filter(
      g =>
        g === group ||
        (segs.length &&
          splitPath(g.label).length > segs.length &&
          keyOf(splitPath(g.label).slice(0, segs.length)) === keyOf(segs))
    );
    const exclude = inside.flatMap(g => g.tabs);
    const next = gBrowser._findTabToBlurTo(tab, exclude);
    if (next) {
      gBrowser.selectedTab = next;
    } else {
      win.BrowserCommands.openTab();
    }
    group.collapsed = true;
    return true;
  }

  destroy() {
    this.gBrowser.removeTabsProgressListener(this.progress);
    this.container.removeEventListener("dblclick", this.onDblClick, true);
    this.container.removeEventListener("click", this.onClick, true);
    const commands = this.win.BrowserCommands;
    if (commands && commands.closeTabOrWindow === this.closeWrapper) {
      commands.closeTabOrWindow = this.closeOriginal;
    }
    const menu = this.win.document.getElementById("tabContextMenu");
    menu?.removeEventListener("popupshowing", this.onMenuShowing);
    for (const el of this.menuItems || []) {
      el.remove();
    }
    for (const tab of this.gBrowser.tabs) {
      tab.querySelector(".zs-rename-input")?.remove();
      tab.removeAttribute("zs-renaming");
      tab.removeAttribute("zs-changed");
      if (tab.hasAttribute("zs-renamed")) {
        // Show the page title while the add-on is off; the name is kept
        // and comes back when it's turned on again.
        tab.removeAttribute("zs-renamed");
        this.restorePageTitle(tab);
      }
    }
  }
}

/* ---- Going to a page that's already in a folder ---------------------------
   In a blank new tab, opening a page from the address bar that's already
   saved in a folder (its original page, or the page it's on now) goes to
   that tab instead, opens its folder and the folders around it, and closes
   the blank tab. Option+Enter (Alt+Enter) opens a second copy as usual.

   Only loads that follow a key press or click in the address bar count, so
   session restore, links and other add-ons opening pages are left alone.
   Picking a "Switch to Tab" row for a folder tab also opens its folders. */
const URLBAR_ACTION_MS = 3000;

class FolderJump {
  constructor(win, decorator) {
    this.win = win;
    this.gBrowser = win.gBrowser;
    this.decorator = decorator;
    this.urlbarActionAt = 0;
    this.bypassUntil = 0;
    this.jumping = new WeakSet();

    this.urlbar = win.document.getElementById("urlbar");
    this.onKey = e => {
      if (e.key !== "Enter") {
        return;
      }
      if (e.altKey) {
        this.bypassUntil = Date.now() + URLBAR_ACTION_MS;
      } else {
        this.urlbarActionAt = Date.now();
      }
    };
    this.onPick = e => {
      if (e.button === 0) {
        this.urlbarActionAt = Date.now();
      }
    };
    this.urlbar?.addEventListener("keydown", this.onKey, true);
    this.urlbar?.addEventListener("mouseup", this.onPick, true);

    this.onSelect = () => {
      const tab = this.gBrowser.selectedTab;
      if (this.fromUrlbar() && options.jumpToFolderTab && decorator.pages.isFolderTab(tab)) {
        decorator.reveal(tab);
      }
    };
    this.gBrowser.tabContainer.addEventListener("TabSelect", this.onSelect);

    const WPL = Ci.nsIWebProgressListener;
    this.progress = {
      onStateChange: (browser, webProgress, request, flags) => {
        if (!(flags & WPL.STATE_START) || !(flags & WPL.STATE_IS_NETWORK) || !webProgress?.isTopLevel) {
          return;
        }
        let url = "";
        try {
          url = request.QueryInterface(Ci.nsIChannel).URI.spec;
        } catch (e) {
          return;
        }
        this.maybeJump(browser, url);
      },
    };
    this.gBrowser.addTabsProgressListener(this.progress);
  }

  fromUrlbar() {
    return Date.now() - this.urlbarActionAt < URLBAR_ACTION_MS && Date.now() >= this.bypassUntil;
  }

  // The folder tab showing or saved with this page, if any.
  find(url, except) {
    const key = pageKey(url);
    if (!key) {
      return null;
    }
    const pages = this.decorator.pages;
    const tabs = this.gBrowser.tabs.filter(t => t !== except && pages.isFolderTab(t));
    const current = tabs.find(t => pageKey(tabURL(t)) === key);
    if (current) {
      return { tab: current, onPage: true };
    }
    const saved = tabs.find(t => pageKey(pages.origin(t)) === key);
    return saved ? { tab: saved, onPage: false } : null;
  }

  maybeJump(browser, url) {
    if (!options.jumpToFolderTab || !this.fromUrlbar() || !/^(https?|file):/.test(url)) {
      return;
    }
    const tab = this.gBrowser.getTabForBrowser(browser);
    if (!tab || !tab.selected || tab.pinned || tab.group || tab.splitview || this.jumping.has(tab)) {
      return;
    }
    // Only a blank new tab; typing over a page you're on still goes there.
    const here = tabURL(tab);
    if (here && !BLANK_RE.test(here)) {
      return;
    }
    const match = this.find(url, tab);
    if (!match) {
      return;
    }
    this.jumping.add(tab);
    this.urlbarActionAt = 0;
    // After the current event, so the address bar finishes its own work.
    this.win.setTimeout(() => this.jump(tab, match), 0);
  }

  jump(tab, { tab: target, onPage }) {
    if (!target.isConnected || target.closing) {
      return;
    }
    try {
      tab.linkedBrowser.stop();
    } catch (e) {}
    this.decorator.reveal(target);
    this.gBrowser.selectedTab = target;
    if (!onPage) {
      // It browsed away; you asked for the page it was saved with.
      this.decorator.pages.goBack(target);
    }
    if (tab.isConnected && !tab.closing) {
      this.gBrowser.removeTab(tab, { animate: false });
    }
    this.win.gURLBar?.handleRevert?.();
  }

  destroy() {
    this.urlbar?.removeEventListener("keydown", this.onKey, true);
    this.urlbar?.removeEventListener("mouseup", this.onPick, true);
    this.gBrowser.tabContainer.removeEventListener("TabSelect", this.onSelect);
    this.gBrowser.removeTabsProgressListener(this.progress);
  }
}

/* ---- New tabs opened from a folder tab --------------------------------------
   Firefox puts a tab opened from a link next to the tab it came from, inside
   its folder, and a blank new tab at the very end of the list. When the tab
   you're on is in a folder, both go to the first spot below the folders
   instead. Duplicates, and tabs made with a folder's own "New Tab" command,
   stay in the folder. */
class NewTabPlacer {
  constructor(win, decorator) {
    this.win = win;
    this.gBrowser = win.gBrowser;
    this.pages = decorator.pages;
    this.openingNewTab = 0;
    this.duplicating = 0;
    // Folders that Firefox opened only because a new tab was put in them.
    this.openedFor = new WeakMap();

    this.unwrap = [
      this.countCalls(win.BrowserCommands, "openTab", "openingNewTab"),
      this.countCalls(win.gBrowser, "duplicateTab", "duplicating"),
      this.countCalls(win.TabContextMenu, "duplicateSelectedTabs", "duplicating"),
      // With a delta it opens an earlier or later page of the tab's history,
      // which counts as a new tab.
      this.countCalls(win, "duplicateTabIn", "duplicating", (tab, where, delta) => !delta),
    ];
    this.onOpen = e => this.handleOpen(e);
    this.onExpand = e => {
      const added = e.target.tabs?.find(t => t.initializing);
      if (added) {
        this.openedFor.set(added, e.target);
      }
    };
    this.gBrowser.tabContainer.addEventListener("TabOpen", this.onOpen);
    this.gBrowser.tabContainer.addEventListener("TabGroupExpand", this.onExpand);
  }

  // Keep this[counter] above zero while object[name] runs. Returns a function
  // that puts the original back.
  countCalls(object, name, counter, applies = () => true) {
    const original = object?.[name];
    if (typeof original !== "function") {
      return () => {};
    }
    const own = Object.hasOwn(object, name);
    const placer = this;
    const wrapper = function (...args) {
      const counts = applies(...args);
      placer[counter] += counts ? 1 : 0;
      try {
        return original.apply(this, args);
      } finally {
        placer[counter] -= counts ? 1 : 0;
      }
    };
    object[name] = wrapper;
    return () => {
      if (object[name] !== wrapper) {
        return;
      }
      if (own) {
        object[name] = original;
      } else {
        delete object[name];
      }
    };
  }

  handleOpen(e) {
    const tab = e.target;
    const from = tab.openerTab || (this.openingNewTab ? this.gBrowser.selectedTab : null);
    if (this.duplicating || e.detail?.adoptedTab || from === tab || !this.pages.isFolderTab(from)) {
      return;
    }
    const folder = from.group;
    // Once Firefox has finished opening the tab, but before it's drawn.
    Promise.resolve().then(() => {
      try {
        this.place(tab, folder);
      } catch (err) {
        console.error("Nested Folders:", err);
      }
    });
  }

  place(tab, folder) {
    if (!tab.isConnected || tab.closing || tab.pinned || tab.splitview) {
      return;
    }
    if (tab.group && tab.group !== folder) {
      return; // something put it in another folder on purpose
    }
    const last = Array.from(this.gBrowser.tabContainer.querySelectorAll("tab-group")).at(-1);
    if (!last) {
      return;
    }
    this.gBrowser.moveTabAfter(tab, last);
    const opened = this.openedFor.get(tab);
    if (opened?.isConnected) {
      opened.collapsed = true;
    }
  }

  destroy() {
    this.gBrowser.tabContainer.removeEventListener("TabOpen", this.onOpen);
    this.gBrowser.tabContainer.removeEventListener("TabGroupExpand", this.onExpand);
    for (const unwrap of this.unwrap) {
      unwrap();
    }
  }
}

/* ---- Upcoming meetings, under the pinned tabs --------------------------------
   calendar.js sends the meetings Google Calendar has reminded you of, and
   whether its tab can still remind you, with setMeetings. Each window draws
   them as rows below the pinned tabs: the title (click to open Calendar), a
   countdown, a Join button for Zoom or Google Meet, and × to hide it. Zoom
   links open in the Zoom app when it's installed. */
const MEETINGS_ID = "nf-meetings";
const CALENDAR_TAB_RE = /^https:\/\/calendar\.google\.com\/calendar\//;
const CALENDAR_SIGN_IN_RE = /^https:\/\/accounts\.google\.com\/.*calendar\.google\.com/;
let meetingList = [];
let meetingStatus = "";
// Meetings you hid with ×, kept until they end, across restarts.
const HIDDEN_MEETINGS_PREF = "extensions.nestedFolders.hiddenMeetings";
const hiddenMeetings = new Set(
  (() => {
    try {
      const saved = JSON.parse(Services.prefs.getStringPref(HIDDEN_MEETINGS_PREF, "[]"));
      return saved.filter(h => h.end > Date.now()).map(h => h.id);
    } catch (e) {
      return [];
    }
  })()
);

function hideMeeting(id) {
  hiddenMeetings.add(id);
  let saved = [];
  try {
    saved = JSON.parse(Services.prefs.getStringPref(HIDDEN_MEETINGS_PREF, "[]"));
  } catch (e) {}
  const m = meetingList.find(x => x.id === id);
  saved = saved.filter(h => h.end > Date.now() && h.id !== id);
  saved.push({ id, end: m ? m.end : Date.now() + 24 * 60 * 60 * 1000 });
  Services.prefs.setStringPref(HIDDEN_MEETINGS_PREF, JSON.stringify(saved.slice(-50)));
}

// https://host.zoom.us/j/123?pwd=abc -> zoommtg://host.zoom.us/join?action=join&confno=123&pwd=abc
function zoomAppURL(url) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/^\/(?:j|w|s)\/(\d{6,})/);
    if (!/(^|\.)zoom\.us$/.test(u.hostname) || !m) {
      return "";
    }
    const q = new URLSearchParams({ action: "join", confno: m[1] });
    const pwd = u.searchParams.get("pwd");
    if (pwd) {
      q.set("pwd", pwd);
    }
    return `zoommtg://${u.hostname}/join?${q}`;
  } catch (e) {
    return "";
  }
}

function zoomAppInstalled() {
  try {
    return Cc["@mozilla.org/uriloader/external-protocol-service;1"]
      .getService(Ci.nsIExternalProtocolService)
      .externalProtocolHandlerExists("zoommtg");
  } catch (e) {
    return false;
  }
}

class MeetingRows {
  constructor(win) {
    this.win = win;
    this.doc = win.document;
    this.timer = null;
    this.format = new win.Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    this.render();
  }

  calendarTab(re = CALENDAR_TAB_RE) {
    const tabs = this.win.gBrowser.tabs.filter(t => re.test(tabURL(t)));
    return tabs.find(t => t.pinned) || tabs[0] || null;
  }

  when(m, now) {
    if (now >= m.start) {
      return `Now \u00b7 until ${this.format.format(m.end)}`;
    }
    const mins = Math.ceil((m.start - now) / 60000);
    if (mins <= 60) {
      return `In ${mins} min \u00b7 ${this.format.format(m.start)}`;
    }
    return `${this.format.format(m.start)} \u2013 ${this.format.format(m.end)}`;
  }

  row({ id, title, when, now, button, action, status }) {
    const doc = this.doc;
    const el = (tag, cls, text) => {
      const e = doc.createElementNS(XHTML_NS, tag);
      if (cls) {
        e.className = cls;
      }
      if (text) {
        e.textContent = text;
      }
      return e;
    };
    const row = el("div", "nf-meeting");
    row.dataset.id = id;
    row.toggleAttribute("nf-now", !!now);
    row.toggleAttribute("nf-status", !!status);
    const text = el("div", "nf-meeting-text");
    text.dataset.action = status ? action : "open";
    text.title = title;
    text.append(el("span", "nf-meeting-title", title), el("span", "nf-meeting-when", when));
    row.append(el("span", "nf-meeting-icon"), text);
    if (button) {
      const b = el("button", "nf-meeting-button", button);
      b.dataset.action = action;
      row.append(b);
    }
    if (!status) {
      const close = el("button", "nf-meeting-close", "\u00d7");
      close.dataset.action = "hide";
      close.title = "Hide";
      row.append(close);
    }
    return row;
  }

  render() {
    const doc = this.doc;
    const pinned = doc.getElementById("pinned-tabs-container");
    const now = Date.now();
    const items = options.calendarMeetings
      ? meetingList.filter(m => !hiddenMeetings.has(m.id) && now < m.end)
      : [];
    const rows = items.map(m =>
      this.row({
        id: m.id,
        title: m.title,
        when: this.when(m, now),
        now: now >= m.start - 60000,
        button: m.joinUrl ? "Join" : "",
        action: "join",
      })
    );
    if (options.calendarMeetings && meetingStatus === "paused") {
      rows.push(
        this.row({
          id: "status",
          title: "Reminders paused",
          when: "Calendar tab isn't responding",
          button: "Reload",
          action: "reload",
          status: true,
        })
      );
    } else if (options.calendarMeetings && meetingStatus === "signed-out") {
      rows.push(
        this.row({
          id: "status",
          title: "Reminders paused",
          when: "Signed out of Google",
          button: "Sign in",
          action: "sign-in",
          status: true,
        })
      );
    }

    let box = doc.getElementById(MEETINGS_ID);
    if (!pinned || !rows.length) {
      box?.remove();
      this.stopTimer();
      return;
    }
    if (!box) {
      box = doc.createElementNS(XHTML_NS, "div");
      box.id = MEETINGS_ID;
      box.addEventListener("click", this);
      // Keep these away from the tab strip, which would open a new tab on a
      // double-click or start a drag.
      for (const type of ["dblclick", "mousedown", "mouseup", "dragstart"]) {
        box.addEventListener(type, e => e.stopPropagation());
      }
    }
    if (box.previousElementSibling !== pinned) {
      pinned.after(box);
    }
    box.replaceChildren(...rows);
    this.startTimer();
  }

  startTimer() {
    if (!this.timer) {
      this.timer = this.win.setInterval(() => this.render(), 15000);
    }
  }

  stopTimer() {
    if (this.timer) {
      this.win.clearInterval(this.timer);
      this.timer = null;
    }
  }

  handleEvent(e) {
    const target = e.target.closest("[data-action]");
    const row = e.target.closest(".nf-meeting");
    if (!target || !row || e.button !== 0) {
      return;
    }
    e.stopPropagation();
    const m = meetingList.find(x => x.id === row.dataset.id);
    switch (target.dataset.action) {
      case "join":
        if (m) {
          this.join(m);
        }
        break;
      case "open":
        this.openCalendar(m);
        break;
      case "hide":
        hideMeeting(row.dataset.id);
        renderMeetings();
        break;
      case "reload": {
        const tab = this.calendarTab();
        if (tab) {
          const { gBrowser } = this.win;
          if (gBrowser.reloadTab) {
            gBrowser.reloadTab(tab);
          } else {
            tab.linkedBrowser.reload();
          }
        }
        break;
      }
      case "sign-in": {
        const tab = this.calendarTab(CALENDAR_SIGN_IN_RE);
        if (tab) {
          this.win.gBrowser.selectedTab = tab;
        }
        break;
      }
    }
  }

  join(m) {
    const win = this.win;
    const app = m.joinKind === "zoom" ? zoomAppURL(m.joinUrl) : "";
    if (app && zoomAppInstalled()) {
      // Firefox asks the first time whether to open Zoom.
      win.openTrustedLinkIn(app, "current");
    } else {
      win.openTrustedLinkIn(m.joinUrl, "tab");
    }
  }

  openCalendar(m) {
    const tab = this.calendarTab();
    if (tab) {
      this.win.gBrowser.selectedTab = tab;
    } else {
      this.win.openTrustedLinkIn(
        `https://calendar.google.com/calendar/u/${(m && m.session) || 0}/r`,
        "tab"
      );
    }
  }

  destroy() {
    this.stopTimer();
    this.doc.getElementById(MEETINGS_ID)?.remove();
  }
}

function renderMeetings() {
  for (const decorator of decorators.values()) {
    decorator.meetings?.render();
  }
}

function setMeetings(list, status) {
  const clean = s => String(s || "").slice(0, 300);
  meetingList = (Array.isArray(list) ? list : [])
    .filter(m => m && Number.isFinite(m.start) && Number.isFinite(m.end))
    .slice(0, 5)
    .map(m => ({
      id: clean(m.id),
      title: clean(m.title) || "Meeting",
      start: m.start,
      end: m.end,
      joinKind: m.joinKind === "zoom" || m.joinKind === "meet" ? m.joinKind : "",
      joinUrl: /^https:\/\//.test(m.joinUrl || "") ? clean(m.joinUrl) : "",
      session: Number(m.session) || 0,
    }));
  meetingStatus = ["ok", "paused", "signed-out", "starting"].includes(status) ? status : "";
  renderMeetings();
}

/* ---- "Change Icon…" in Firefox's folder panel ------------------------------
   Right-clicking a folder opens Firefox's own folder panel (tabgroup-menu).
   Its button list is built when it first opens, so the button is added each
   time it opens, if it isn't there yet. Clicking it opens the settings page at
   that folder's icon picker. If Firefox changes the panel and the list isn't
   found, the button is simply missing; the settings page still works. */
const ICON_BUTTON_ID = "nestedFolders_changeIcon";

class FolderIconMenu {
  constructor(win) {
    this.win = win;
    this.editor = win.document.getElementById("tab-group-editor");
    this.onShowing = e => this.handleShowing(e);
    this.editor?.addEventListener("popupshowing", this.onShowing);
  }

  handleShowing(e) {
    const editor = this.editor;
    const actions = editor.querySelector(".tab-group-edit-actions");
    if (!actions || e.target !== editor.panel) {
      return;
    }
    let button = actions.querySelector(`#${ICON_BUTTON_ID}`);
    if (!button) {
      const doc = this.win.document;
      button = doc.createXULElement("toolbarbutton");
      button.id = ICON_BUTTON_ID;
      button.className = "subviewbutton";
      button.setAttribute("tabindex", "0");
      button.setAttribute("label", "Change Icon…");
      button.addEventListener("command", () => this.openPicker());
      const before = actions.querySelector("#tabGroupEditor_saveAndCloseGroup");
      actions.insertBefore(button, before && before.parentNode === actions ? before : null);
    }
    const group = editor.activeGroup;
    const live = group && liveFolders.has(keyOf(splitPath(group.label)));
    button.hidden = !group || live || !options.theme;
  }

  openPicker() {
    const group = this.editor.activeGroup;
    if (!group || !startExtension) {
      return;
    }
    const path = splitPath(group.label).join(" / ");
    const url = `${startExtension.baseURI.resolve("options.html")}#icon=${encodeURIComponent(path)}`;
    this.editor.close();
    this.win.switchToTabHavingURI(url, true, {
      ignoreFragment: "whenComparingAndReplace",
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
  }

  destroy() {
    this.editor?.removeEventListener("popupshowing", this.onShowing);
    this.editor?.querySelector(`#${ICON_BUTTON_ID}`)?.remove();
  }
}

class WindowDecorator {
  constructor(win) {
    this.win = win;
    this.container = win.gBrowser.tabContainer;
    this.pending = false;
    for (const type of EVENTS) {
      this.container.addEventListener(type, this);
    }
    // Firefox copies a group's full name onto its label whenever the name
    // changes; watch for that so the short name can be put back.
    // It also renames tabs back when Firefox sets a new page title.
    this.observer = new win.MutationObserver(mutations => {
      let groupChanged = false;
      for (const m of mutations) {
        if (m.target.localName === "tab-group") {
          groupChanged = true;
        } else if (m.attributeName === "label" && m.target.hasAttribute("zs-renamed")) {
          this.pages.keepTitle(m.target);
        }
      }
      if (groupChanged) {
        this.schedule();
      }
    });
    this.observer.observe(this.container, {
      subtree: true,
      attributes: true,
      attributeFilter: ["label", "collapsed"],
    });
    this.pages = new TabPages(win, this);
    this.iconMenu = new FolderIconMenu(win);
    this.jump = new FolderJump(win, this);
    this.newTabs = new NewTabPlacer(win, this);
    this.meetings = new MeetingRows(win);
    this.applyOptions();
    this.holdAutoScroll();
    this.onUnload = () => decorators.delete(win);
    win.addEventListener("unload", this.onUnload, { once: true });
    this.schedule();
  }

  // The animation speed. Set on the tab strip itself, where it beats the
  // add-on's and theme.css's values; "normal" leaves theirs.
  applyOptions() {
    const speed = FOLD_SPEEDS[options.foldSpeed];
    if (speed) {
      this.container.style.setProperty("--nf-d", speed);
    } else {
      this.container.style.removeProperty("--nf-d");
    }
    // theme.css follows an active Firefox theme unless this is set.
    this.win.document.documentElement.toggleAttribute("nf-own-colours", !options.followTheme);
    this.meetings?.render();
  }

  handleEvent(event) {
    if (event.type === "TabGroupExpand" || event.type === "TabGroupCollapse") {
      this.startFolding();
    }
    this.schedule();
  }

  /* While a folder opens or closes, the tab list can start or stop
     overflowing, and Firefox then scrolls the selected tab into view, which
     jerks the folder you clicked up or down. Firefox skips that scroll
     while it thinks a folder is animating, but it only waits for horizontal
     tab-width animations, so for our fold it stops waiting at once. Hold
     the scroll off until the fold has finished, unless a different tab gets
     selected meanwhile. */
  startFolding() {
    const raw = this.win.getComputedStyle(this.container).getPropertyValue("--nf-d").trim();
    let ms = parseFloat(raw);
    if (!Number.isFinite(ms)) {
      ms = 380;
    } else if (raw.endsWith("s") && !raw.endsWith("ms")) {
      ms *= 1000;
    }
    this.foldingUntil = this.win.performance.now() + ms + 150;
    this.foldingSelected = this.win.gBrowser.selectedTab;
  }

  isFolding() {
    return (
      this.win.performance.now() < (this.foldingUntil || 0) &&
      this.win.gBrowser.selectedTab === this.foldingSelected
    );
  }

  holdAutoScroll() {
    const container = this.container;
    const original = container._handleTabSelect;
    if (typeof original !== "function") {
      return;
    }
    const decorator = this;
    this.autoScrollWrapper = function (...args) {
      if (decorator.isFolding()) {
        return undefined;
      }
      return original.apply(this, args);
    };
    container._handleTabSelect = this.autoScrollWrapper;
  }

  releaseAutoScroll() {
    if (this.autoScrollWrapper && this.container._handleTabSelect === this.autoScrollWrapper) {
      // Firefox's own version lives on the prototype.
      delete this.container._handleTabSelect;
    }
  }

  schedule() {
    if (this.pending) {
      return;
    }
    this.pending = true;
    this.win.requestAnimationFrame(() => {
      this.pending = false;
      try {
        this.update();
      } catch (e) {
        console.error("Nested Folders:", e);
      }
    });
  }

  groups() {
    return Array.from(this.container.querySelectorAll("tab-group"));
  }

  // Open a tab's folder and every folder around it, so the tab shows.
  reveal(tab) {
    const group = tab?.group;
    if (!group) {
      return;
    }
    const byKey = new Map();
    for (const g of this.groups()) {
      const key = keyOf(splitPath(g.label));
      if (!byKey.has(key)) {
        byKey.set(key, g);
      }
    }
    const segs = splitPath(group.label);
    for (let i = 1; i < segs.length; i++) {
      const ancestor = byKey.get(keyOf(segs.slice(0, i)));
      if (ancestor?.collapsed) {
        ancestor.collapsed = false;
      }
    }
    if (group.collapsed) {
      group.collapsed = false;
    }
  }

  update() {
    const info = this.groups().map(g => {
      const segs = splitPath(g.label);
      return { g, segs, key: keyOf(segs) };
    });
    // The first group with a given path is the real parent for that path.
    const byKey = new Map();
    for (const o of info) {
      if (o.segs.length && !byKey.has(o.key)) {
        byKey.set(o.key, o.g);
      }
    }

    for (const { g, segs, key } of info) {
      const depth = String(Math.max(0, segs.length - 1));
      setAttr(g, "zs-depth", depth);
      if (g.style.getPropertyValue("--zs-depth") !== depth) {
        g.style.setProperty("--zs-depth", depth);
      }

      let hidden = false;
      for (let i = 1; i < segs.length; i++) {
        const ancestor = byKey.get(keyOf(segs.slice(0, i)));
        if (ancestor?.collapsed) {
          hidden = true;
          break;
        }
      }
      g.toggleAttribute("zs-hidden", hidden);

      const hasChildren =
        segs.length > 0 &&
        info.some(
          o =>
            o.segs.length > segs.length &&
            keyOf(o.segs.slice(0, segs.length)) === key
        );
      g.toggleAttribute("zs-parent", hasChildren);

      const live = liveFolders.get(key);
      if (live) {
        setAttr(g, "zs-live", live.source);
      } else {
        g.removeAttribute("zs-live");
      }
      g.toggleAttribute("zs-github", segs.at(-1)?.toLowerCase() === "github");
      g.toggleAttribute("zs-jira", segs.at(-1)?.toLowerCase() === "jira");
      g.toggleAttribute("zs-live-error", !!live?.error);

      // A custom icon replaces the folder (or GitHub or Jira) icon, by setting the
      // same variables theme.css draws it from. Live folders keep the pull
      // request icon, which shows when a refresh fails.
      const icon = live === undefined ? folderIcons.get(key) : undefined;
      const iconValue = icon ? `url("${icon}")` : "";
      if (g.style.getPropertyValue("--zs-folder-icon-open") !== iconValue) {
        if (icon) {
          g.style.setProperty("--zs-folder-icon-open", iconValue);
          g.style.setProperty("--zs-folder-icon-closed", iconValue);
        } else {
          g.style.removeProperty("--zs-folder-icon-open");
          g.style.removeProperty("--zs-folder-icon-closed");
        }
      }
      g.toggleAttribute("zs-icon", !!icon);

      // Firefox puts the group's name into the label as its text; show only
      // the last part of the path there. The group's real name is unchanged.
      const label = g.labelElement;
      const shortName = segs.at(-1) || g.label || "​";
      if (label && label.textContent !== shortName) {
        label.textContent = shortName;
      }
    }

    // Keep placeholder tabs hidden whatever showed them (each change to the
    // tab strip, a tab being shown included, brings us here).
    for (const tab of this.win.gBrowser.tabs) {
      if (!tab.hidden && tab.group && isPlaceholderTab(tab)) {
        hidePlaceholder(tab);
      }
    }

    this.measure();
    this.pages.update();
  }

  // Folding animates to and from a fixed height (Firefox can't animate an
  // automatic one), so take the natural heights from rows that never fold:
  // a top-level folder's row and a loose tab.
  measure() {
    const c = this.container;
    if (!c.verticalMode || !c.hasAttribute("expanded")) {
      return;
    }
    const set = (name, px) => {
      if (px >= 16 && px <= 96) {
        const v = `${Math.round(px * 2) / 2}px`;
        if (c.style.getPropertyValue(name) !== v) {
          c.style.setProperty(name, v);
        }
      }
    };
    const top = this.groups().find(g => g.getAttribute("zs-depth") === "0");
    if (top?.labelContainerElement) {
      set("--nf-row-h", top.labelContainerElement.getBoundingClientRect().height);
    }
    // Not the first tab under the folders: it carries the divider's space.
    const loose = Array.from(this.win.gBrowser.visibleTabs).filter(
      t => !t.group && !t.pinned && t.previousElementSibling?.localName !== "tab-group"
    );
    if (loose.length) {
      set("--nf-tab-h", loose.at(-1).getBoundingClientRect().height);
    }
  }

  destroy() {
    for (const type of EVENTS) {
      this.container.removeEventListener(type, this);
    }
    this.observer.disconnect();
    this.releaseAutoScroll();
    this.pages.destroy();
    this.iconMenu.destroy();
    this.jump.destroy();
    this.newTabs.destroy();
    this.meetings.destroy();
    this.container.style.removeProperty("--nf-row-h");
    this.container.style.removeProperty("--nf-tab-h");
    this.container.style.removeProperty("--nf-d");
    this.win.document.documentElement.removeAttribute("nf-own-colours");
    this.win.removeEventListener("unload", this.onUnload);
    for (const g of this.groups()) {
      g.removeAttribute("zs-depth");
      g.removeAttribute("zs-hidden");
      g.removeAttribute("zs-parent");
      g.removeAttribute("zs-live");
      g.removeAttribute("zs-live-error");
      g.removeAttribute("zs-github");
      g.removeAttribute("zs-jira");
      g.style.removeProperty("--zs-depth");
      g.style.removeProperty("--zs-folder-icon-open");
      g.style.removeProperty("--zs-folder-icon-closed");
      g.removeAttribute("zs-icon");
      if (g.labelElement) {
        g.labelElement.textContent = g.label || "​";
      }
    }
  }
}

const decorators = new Map();
// Live folders: path key -> { source: "github" | "jira", error: last error or "" }.
let liveFolders = new Map();
// Custom folder icons: path key -> SVG data: URI.
let folderIcons = new Map();
let started = false;
let sheetURI = null;
let themeURI = null;

function styleSheetService() {
  return Components.classes["@mozilla.org/content/style-sheet-service;1"].getService(
    Components.interfaces.nsIStyleSheetService
  );
}

function decorate(win) {
  if (!win.gBrowser || decorators.has(win)) {
    return;
  }
  decorators.set(win, new WindowDecorator(win));
}

const windowObserver = {
  observe(subject, topic) {
    if (topic === "browser-delayed-startup-finished") {
      decorate(subject);
    }
  },
};

let startExtension = null;

function isPlaceholderTab(tab) {
  if (tab.hasAttribute(PLACEHOLDER_ATTR)) {
    return true;
  }
  const base = startExtension?.baseURI.resolve("folder.html");
  return !!base && (tab.linkedBrowser?.currentURI?.spec || "").startsWith(base);
}

// Hide under our own name, not the add-on's ID: Firefox shows every tab an
// add-on hid when that add-on updates (unless it has the tabHide permission),
// which would leave the placeholders showing in the sidebar after an update.
// Turning the add-on off closes them instead (see stop).
function hidePlaceholder(tab) {
  tab.setAttribute(PLACEHOLDER_ATTR, "true");
  const win = tab.documentGlobal || tab.ownerGlobal;
  if (!tab.hidden && !tab.selected) {
    win.gBrowser.hideTab(tab, PLACEHOLDER_HIDER);
  } else if (tab.hidden) {
    win.SessionStore.setCustomTabValue(tab, "hiddenBy", PLACEHOLDER_HIDER);
  }
}

// The look (theme.css, which used to be userChrome.css). The stamp makes a
// reinstalled add-on load its new theme instead of a cached copy of the old
// one. Later-registered sheets win ties, so after turning the look back on,
// the add-on's own sheet is registered again after it.
function loadTheme() {
  if (themeURI || !startExtension) {
    return;
  }
  const sss = styleSheetService();
  themeURI = Services.io.newURI(
    `${startExtension.baseURI.resolve("theme.css")}?v=${Date.now()}`
  );
  try {
    sss.loadAndRegisterSheet(themeURI, sss.USER_SHEET);
  } catch (e) {
    console.error("Nested Folders: couldn't load theme.css", e);
    themeURI = null;
    return;
  }
  if (sheetURI && sss.sheetRegistered(sheetURI, sss.USER_SHEET)) {
    sss.unregisterSheet(sheetURI, sss.USER_SHEET);
    sss.loadAndRegisterSheet(sheetURI, sss.USER_SHEET);
  }
}

function unloadTheme() {
  const sss = styleSheetService();
  if (themeURI && sss.sheetRegistered(themeURI, sss.USER_SHEET)) {
    sss.unregisterSheet(themeURI, sss.USER_SHEET);
  }
  themeURI = null;
}

function setOptions(next) {
  const before = options;
  options = { ...DEFAULT_OPTIONS };
  for (const key of Object.keys(DEFAULT_OPTIONS)) {
    if (typeof next?.[key] === typeof DEFAULT_OPTIONS[key]) {
      options[key] = next[key];
    }
  }
  Services.prefs.setStringPref(OPTIONS_PREF, JSON.stringify(options));
  if (!started) {
    return;
  }
  if (options.theme !== before.theme) {
    if (options.theme) {
      loadTheme();
    } else {
      unloadTheme();
    }
  }
  for (const decorator of decorators.values()) {
    decorator.applyOptions();
    decorator.schedule();
  }
}

/* ---- Folder tabs in the address bar -------------------------------------
   Typing part of a folder tab's name, title or address adds a row for it near
   the top of the address bar's list. It's a normal "Switch to Tab" row, so
   picking it goes to the tab (closing a blank new tab, as Firefox does), and
   FolderJump opens its folders. The address bar's code is Firefox's own and
   changes more often than its tab code, so if anything here is missing the
   rows are simply left out. */
const ADDRESS_BAR_SAP = "urlbar";
const MAX_FOLDER_ROWS = 3;
let folderTabsProvider = null;

function startAddressBar() {
  if (folderTabsProvider) {
    return;
  }
  try {
    const { UrlbarProvider } = ChromeUtils.importESModule(
      "moz-src:///browser/components/urlbar/UrlbarUtils.sys.mjs"
    );
    const { ProvidersManager } = ChromeUtils.importESModule(
      "moz-src:///browser/components/urlbar/UrlbarProvidersManager.sys.mjs"
    );
    const { UrlbarResult } = ChromeUtils.importESModule(
      "chrome://browser/content/urlbar/UrlbarResult.mjs"
    );
    const { UrlbarShared } = ChromeUtils.importESModule(
      "chrome://browser/content/urlbar/UrlbarShared.mjs"
    );
    const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
      "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
    );

    class NestedFoldersTabs extends UrlbarProvider {
      get type() {
        return UrlbarShared.PROVIDER_TYPE.PROFILE;
      }

      async isActive(queryContext) {
        return (
          options.jumpToFolderTab &&
          queryContext.sapName === ADDRESS_BAR_SAP &&
          queryContext.trimmedLowerCaseSearchString.length >= 2
        );
      }

      startQuery(queryContext, addCallback) {
        const words = queryContext.trimmedLowerCaseSearchString.split(/\s+/).filter(Boolean);
        let added = 0;
        for (const [win, decorator] of decorators) {
          if (PrivateBrowsingUtils.isWindowPrivate(win) !== !!queryContext.isPrivate) {
            continue;
          }
          const pages = decorator.pages;
          for (const tab of win.gBrowser.tabs) {
            if (added >= MAX_FOLDER_ROWS) {
              return;
            }
            if (!pages.isFolderTab(tab) || tab.selected) {
              continue;
            }
            const url = tabURL(tab);
            if (!isRealPage(url)) {
              continue;
            }
            const folder = splitPath(tab.group.label).join(" / ");
            const name = pages.customTitle(tab) || tab.label;
            const text = [name, tab.label, url, pages.origin(tab), folder].join(" ").toLowerCase();
            if (!words.every(w => text.includes(w))) {
              continue;
            }
            added++;
            addCallback(
              this,
              new UrlbarResult({
                type: UrlbarShared.RESULT_TYPE.TAB_SWITCH,
                source: UrlbarShared.RESULT_SOURCE.TABS,
                suggestedIndex: added,
                payload: {
                  url,
                  title: name, // Firefox shows the folder as a label beside it
                  icon: tab.getAttribute("image") || undefined,
                  tabGroup: tab.group.id,
                },
              })
            );
          }
        }
      }
    }

    const provider = new NestedFoldersTabs();
    ProvidersManager.getInstanceForSap(ADDRESS_BAR_SAP).registerProvider(provider);
    folderTabsProvider = { provider, ProvidersManager };
  } catch (e) {
    console.warn("Nested Folders: folder tabs won't show in the address bar.", e);
  }
}

function stopAddressBar() {
  if (!folderTabsProvider) {
    return;
  }
  const { provider, ProvidersManager } = folderTabsProvider;
  folderTabsProvider = null;
  try {
    ProvidersManager.getInstanceForSap(ADDRESS_BAR_SAP).unregisterProvider(provider);
  } catch (e) {}
}

function start(extension) {
  if (started) {
    return;
  }
  started = true;
  const sss = styleSheetService();
  // The look goes first, so the add-on's own rules below can build on it.
  startExtension = extension || startExtension;
  if (options.theme) {
    loadTheme();
  }
  sheetURI = Services.io.newURI(
    "data:text/css;charset=utf-8," + encodeURIComponent(CSS)
  );
  if (!sss.sheetRegistered(sheetURI, sss.USER_SHEET)) {
    sss.loadAndRegisterSheet(sheetURI, sss.USER_SHEET);
  }
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    if (win.gBrowserInit?.delayedStartupFinished) {
      decorate(win);
    }
  }
  Services.obs.addObserver(windowObserver, "browser-delayed-startup-finished");
  startAddressBar();
}

function stop({ closePlaceholders }) {
  if (!started) {
    return;
  }
  started = false;
  Services.obs.removeObserver(windowObserver, "browser-delayed-startup-finished");
  stopAddressBar();
  for (const [win, decorator] of decorators) {
    decorator.destroy();
    if (closePlaceholders) {
      for (const tab of Array.from(win.gBrowser.tabs)) {
        if (tab.hasAttribute(PLACEHOLDER_ATTR)) {
          win.gBrowser.removeTab(tab, { animate: false });
        }
      }
    }
  }
  decorators.clear();
  const sss = styleSheetService();
  for (const uri of [sheetURI, themeURI]) {
    if (uri && sss.sheetRegistered(uri, sss.USER_SHEET)) {
      sss.unregisterSheet(uri, sss.USER_SHEET);
    }
  }
  sheetURI = null;
  themeURI = null;
  startExtension = null;
}

this.nestedFolders = class extends ExtensionAPI {
  static onUninstall() {
    Services.prefs.clearUserPref(OPTIONS_PREF);
    Services.prefs.clearUserPref(HIDDEN_MEETINGS_PREF);
  }

  onStartup() {
    start(this.extension);
  }

  onShutdown(isAppShutdown) {
    if (isAppShutdown) {
      return;
    }
    // Disabled or removed: undo everything and close the hidden placeholder
    // tabs, so no invisible tabs are left behind.
    stop({ closePlaceholders: true });
  }

  getAPI(context) {
    const { extension } = context;
    return {
      nestedFolders: {
        async init() {
          start(extension);
        },
        fetchSignedIn(url, headers) {
          return fetchSignedIn(url, headers);
        },
        checkLocalUpdate(path) {
          return checkLocalUpdate(extension, path);
        },
        async getSetup() {
          return {
            verticalTabs: SETUP.verticalTabs.check(),
            restoreSession: SETUP.restoreSession.check(),
            firefoxVersion: Services.appinfo.version,
            // For the folder sync setting: is this Firefox signed in to Sync,
            // and are bookmarks and add-ons (which carries storage.sync) on?
            syncSignedIn: !!Services.prefs.getStringPref("services.sync.username", ""),
            syncBookmarks: Services.prefs.getBoolPref("services.sync.engine.bookmarks", true),
            syncAddons: Services.prefs.getBoolPref("services.sync.engine.addons", true),
          };
        },
        async setMeetings(list, status) {
          setMeetings(list, status);
        },
        async setFolderIcons(icons) {
          folderIcons = new Map();
          for (const { path, icon } of icons || []) {
            // Only SVG images the add-on made itself (from icons.js).
            if (typeof icon === "string" && icon.startsWith("data:image/svg+xml,")) {
              folderIcons.set(keyOf(splitPath(path)), icon.replace(/"/g, "%22"));
            }
          }
          for (const decorator of decorators.values()) {
            decorator.schedule();
          }
        },
        async setOptions(next) {
          setOptions(next);
        },
        async applySetup(item) {
          SETUP[item]?.apply();
        },
        async setLiveFolders(folders) {
          liveFolders = new Map(
            folders.map(f => [
              keyOf(splitPath(f.path)),
              { source: f.source === "jira" ? "jira" : "github", error: f.error || "" },
            ])
          );
          // Only a bare host name: no scheme, path, port or user.
          jiraHosts = new Set(
            folders
              .filter(f => f.source === "jira" && /^[a-z0-9.-]+$/i.test(f.host || ""))
              .map(f => f.host.toLowerCase())
          );
          for (const decorator of decorators.values()) {
            decorator.schedule();
          }
        },
        async getTabInfo(tabIds) {
          const out = [];
          for (const id of tabIds) {
            const tab = extension.tabManager.get(id, null)?.nativeTab;
            const pages = tab && decorators.get(tab.ownerDocument?.defaultView)?.pages;
            if (!pages) {
              continue;
            }
            out.push({ tabId: id, origin: pages.origin(tab), title: pages.customTitle(tab) });
          }
          return out;
        },
        async setTabInfo(tabId, info) {
          const tab = extension.tabManager.get(tabId, null)?.nativeTab;
          const pages = tab && decorators.get(tab.ownerDocument?.defaultView)?.pages;
          pages?.setInfo(tab, info || {});
        },
        async ensureSyncRoot() {
          return ensureSyncRoot();
        },
        async whenSessionRestored() {
          // Every browser window has SessionStore; its module path has moved
          // between Firefox versions.
          const win = Services.wm.getMostRecentWindow("navigator:browser");
          await win?.SessionStore?.promiseAllWindowsRestored;
        },
        onTabInfoChanged: new (extensionCommon().EventManager)({
          context,
          name: "nestedFolders.onTabInfoChanged",
          register: fire => {
            tabInfoListeners.add(fire);
            return () => tabInfoListeners.delete(fire);
          },
        }).api(),
        async hideTabs(tabIds) {
          for (const id of tabIds) {
            const tab = extension.tabManager.get(id, null)?.nativeTab;
            if (!tab) {
              continue;
            }
            hidePlaceholder(tab);
          }
        },
      },
    };
  }
};
