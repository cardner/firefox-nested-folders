/* Nested Folders: first-run setup checklist.
 *
 * Shows whether the Firefox settings the add-on needs are on, and turns one
 * on when its button is clicked. The privileged part
 * (experiment/parent.js, getSetup and applySetup) does the reading and
 * writing; nothing changes until a button is clicked.
 */
"use strict";

const statusEl = document.getElementById("setup-status");

async function refresh() {
  // Without extensions.experiments.enabled, Firefox loads the add-on but not
  // its privileged part, so nothing here can work yet.
  if (!browser.nestedFolders) {
    for (const button of document.querySelectorAll(".turn-on")) {
      button.hidden = true;
    }
    statusEl.className = "status error";
    statusEl.textContent =
      "Firefox hasn't let this add-on change the sidebar yet. In about:config, set " +
      "extensions.experiments.enabled to true. Then, in about:addons, turn Nested " +
      "Folders off and on again, and reopen this page from its settings.";
    return;
  }
  const state = await browser.nestedFolders.getSetup();
  let done = 0;
  for (const step of document.querySelectorAll(".step")) {
    const on = !!state[step.dataset.item];
    done += on;
    step.classList.toggle("done", on);
    step.querySelector(".badge").textContent = on ? "On" : "";
    step.querySelector(".turn-on").hidden = on;
  }
  const total = document.querySelectorAll(".step").length;
  statusEl.className = "status" + (done === total ? " ok" : "");
  statusEl.textContent =
    done === total ? "All set. Your folders will show in the sidebar, and your tabs will reopen after you quit." : "";
}

for (const step of document.querySelectorAll(".step")) {
  step.querySelector(".turn-on").addEventListener("click", async event => {
    event.target.disabled = true;
    try {
      await browser.nestedFolders.applySetup(step.dataset.item);
    } finally {
      event.target.disabled = false;
      refresh();
    }
  });
}

// Pick up changes made elsewhere, such as in about:config.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    refresh();
  }
});

refresh();
