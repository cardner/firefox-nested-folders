/* Nested Folders calendar probe.
   Runs in Google Calendar's page. When Calendar shows a notification (or an
   alert), it saves a copy of what was in it, then lets it through unchanged.
   It also notes whether Zoom links and event IDs can be found on the page at
   that moment. Results are kept in this add-on's storage only; see them on
   its Options page. Zoom and Meet links are masked before saving. */
"use strict";

const page = window.wrappedJSObject;
const MAX_ENTRIES = 40;

// Keep that a link was there and which kind, never the meeting ID or password.
function mask(text) {
  return String(text)
    .replace(/https?:\/\/([\w.-]*zoom\.us)\/(j|w|my|s)\/[^\s"'<>\\]*/gi, "https://$1/$2/<hidden>")
    .replace(/(zoommtg:\/\/[^\s"'<>\\]*)/gi, "zoommtg://<hidden>")
    .replace(/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/gi, "meet.google.com/<hidden>")
    .replace(/(meeting id|passcode|password)\s*:?\s*[\d\s]{6,}/gi, "$1: <hidden>");
}

// A JSON-safe copy of an object from the page.
function plain(value) {
  try {
    const raw = value && value.wrappedJSObject ? value.wrappedJSObject : value;
    return JSON.parse(mask(JSON.stringify(raw === undefined ? null : raw)));
  } catch (e) {
    return "(couldn't copy: " + e + ")";
  }
}

let queue = Promise.resolve();
function save(entry) {
  entry.at = new Date().toISOString();
  queue = queue.then(async () => {
    const { log = [] } = await browser.storage.local.get("log");
    log.push(entry);
    await browser.storage.local.set({ log: log.slice(-MAX_ENTRIES) });
  }).catch(() => {});
}

// What else the page offers at the moment a notification fires.
function scanPage(title) {
  setTimeout(() => {
    try {
      const words = String(title).toLowerCase().split(/\s+/).filter(w => w.length > 2).slice(0, 4);
      const chips = Array.from(document.querySelectorAll("[data-eventid]"));
      const matching = chips.filter(el => {
        const text = ((el.getAttribute("aria-label") || "") + " " + el.textContent).toLowerCase();
        return words.length && words.every(w => text.includes(w));
      });
      const zoomLinks = document.querySelectorAll('a[href*="zoom.us"]').length;
      save({
        kind: "page-scan",
        forTitle: String(title),
        eventChipsOnPage: chips.length,
        matchingChips: matching.slice(0, 3).map(el => ({
          hasEventId: !!el.getAttribute("data-eventid"),
          eventIdLength: (el.getAttribute("data-eventid") || "").length,
          label: mask((el.getAttribute("aria-label") || el.textContent || "").slice(0, 300)),
        })),
        zoomLinksOnPage: zoomLinks,
        zoomTextOnPage: /zoom\.us/i.test(document.body ? document.body.innerText : ""),
      });
    } catch (e) {
      save({ kind: "page-scan", error: String(e) });
    }
  }, 800);
}

function record(kind, title, options) {
  save({ kind, title: mask(title), options: plain(options) });
  scanPage(title);
}

// 1. Notifications made by the page: new Notification(title, options)
try {
  const Original = page.Notification;
  if (Original) {
    const wrapper = exportFunction(function (title, options) {
      try {
        record("notification", title, options);
      } catch (e) {}
      return new Original(title, options);
    }, page);
    const w = wrapper.wrappedJSObject || wrapper;
    const statics = Original.wrappedJSObject || Original;
    Object.defineProperty(w, "permission", {
      get: exportFunction(() => statics.permission, page),
      configurable: true,
    });
    w.requestPermission = statics.requestPermission;
    w.prototype = statics.prototype;
    if ("maxActions" in statics) {
      w.maxActions = statics.maxActions;
    }
    page.Notification = wrapper;
  }
} catch (e) {
  save({ kind: "setup-error", step: "Notification", error: String(e) });
}

// 2. Notifications shown through the page's service worker registration
try {
  const proto = page.ServiceWorkerRegistration && page.ServiceWorkerRegistration.prototype;
  if (proto && proto.showNotification) {
    const original = proto.showNotification;
    exportFunction(
      function (title, options) {
        try {
          record("service-worker-notification", title, options);
        } catch (e) {}
        return original.call(this, title, options);
      },
      proto,
      { defineAs: "showNotification" }
    );
  }
} catch (e) {
  save({ kind: "setup-error", step: "showNotification", error: String(e) });
}

// 3. Calendar's "Alerts" option uses the page's alert box
try {
  const originalAlert = page.alert;
  exportFunction(
    function (message) {
      try {
        record("alert", String(message), null);
      } catch (e) {}
      return originalAlert.call(page, message);
    },
    page,
    { defineAs: "alert" }
  );
} catch (e) {
  save({ kind: "setup-error", step: "alert", error: String(e) });
}

// Once per page load: can notifications show, and is a service worker in charge?
window.addEventListener("load", () => {
  setTimeout(() => {
    const controller = navigator.serviceWorker && navigator.serviceWorker.controller;
    browser.storage.local.set({
      status: {
        at: new Date().toISOString(),
        notificationPermission: page.Notification ? page.Notification.permission : "(none)",
        serviceWorkerInCharge: !!controller,
        serviceWorkerScript: controller ? controller.scriptURL.replace(/\?.*/, "") : "",
        page: location.pathname,
      },
    });
  }, 2000);
});
