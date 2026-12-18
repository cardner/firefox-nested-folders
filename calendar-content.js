/* Nested Folders: runs in Google Calendar's page while "Show upcoming
   meetings" is on (registered by calendar.js).

   Calendar works out when a reminder is due in its page, then shows it
   through its service worker registration. This script steps in front of
   that call, passes a copy of the reminder (title, text, start time, event
   ID) to the add-on, and lets the notification through unchanged. It also
   checks in once a minute, so the add-on can tell when reminders have
   stopped. Nothing is sent anywhere but the add-on itself. */
"use strict";

(() => {
  // The add-on may also inject this into a Calendar tab that's already open.
  if (window.nestedFoldersCalendar) {
    return;
  }
  window.nestedFoldersCalendar = true;

  const page = window.wrappedJSObject;
  const send = message => browser.runtime.sendMessage(message).catch(() => {});

  function report(title, options) {
    try {
      const o = (options && options.wrappedJSObject) || options || {};
      const data = o.data && (o.data.wrappedJSObject || o.data);
      send({
        type: "calendar-reminder",
        title: String(title || ""),
        body: String(o.body || ""),
        tag: String(o.tag || ""),
        start: Number(o.timestamp) || 0,
        session: Number(data && data.sessionIndex) || 0,
      });
    } catch (e) {
      // A reminder we can't read is skipped; Calendar still shows it.
    }
  }

  // Reminders shown through the service worker registration (what Calendar uses).
  try {
    const proto = page.ServiceWorkerRegistration && page.ServiceWorkerRegistration.prototype;
    if (proto && proto.showNotification) {
      const original = proto.showNotification;
      exportFunction(
        function (title, options) {
          report(title, options);
          return original.call(this, title, options);
        },
        proto,
        { defineAs: "showNotification" }
      );
    }
  } catch (e) {}

  // Reminders made directly by the page, in case Calendar switches to them.
  try {
    const Original = page.Notification;
    if (Original) {
      const wrapper = exportFunction(function (title, options) {
        report(title, options);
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
  } catch (e) {}

  // Check in, so the add-on knows reminders can still arrive.
  const checkIn = () =>
    send({
      type: "calendar-alive",
      app: location.pathname.startsWith("/calendar"),
      notifications: page.Notification ? String(page.Notification.permission) : "",
    });
  checkIn();
  setInterval(checkIn, 60 * 1000);
})();
