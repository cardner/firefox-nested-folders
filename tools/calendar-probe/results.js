"use strict";
const out = document.getElementById("out");
const note = document.getElementById("note");

async function show() {
  const { status = null, log = [] } = await browser.storage.local.get(["status", "log"]);
  out.textContent = status || log.length
    ? JSON.stringify({ status, log }, null, 2)
    : "Nothing recorded yet. Is Google Calendar open, and reloaded since this add-on was installed?";
  note.textContent = log.length ? `${log.length} entries` : "";
}

document.getElementById("refresh").onclick = show;
document.getElementById("copy").onclick = async () => {
  await navigator.clipboard.writeText(out.textContent);
  note.textContent = "Copied. Check it before pasting: event titles are included.";
};
document.getElementById("clear").onclick = async () => {
  await browser.storage.local.clear();
  show();
};
browser.storage.onChanged.addListener(show);
show();
