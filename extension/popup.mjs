import { defaults, filename } from "./naming.mjs";

const byId = id => document.getElementById(id);
const sample = { title: "Attention Is All You Need", year: "2017", family: "Vaswani" };
const settings = await chrome.storage.local.get(defaults);
const [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
let generation = 0;

async function preview() {
  const current = ++generation;
  byId("state").textContent = settings.enabled ? "Auto-rename" : "Paused";
  byId("copy").hidden = true;
  byId("name").textContent = "Looking up this paper…";
  byId("source").textContent = "";
  const result = settings.enabled && !tab?.incognito && tab?.url
    ? await chrome.runtime.sendMessage({ type: "preview", url: tab.url }) : {};
  if (current !== generation) return;
  const paper = result.paper;
  byId("label").textContent = paper ? "Filename preview" : "Example filename";
  byId("source").textContent = paper?.source === "page" ? "Article page" : paper?.source || "";
  byId("name").textContent = filename(paper || sample, settings.format);
  byId("copy").hidden = !paper;
  byId("notice").textContent = !settings.enabled ? "Auto-rename is off. Downloads keep their original names."
    : tab?.incognito ? "Auto-rename is off in private windows."
    : result.error ? "Lookup failed. Unrecognized PDFs keep their original names."
    : paper ? "Chrome adds a number if the filename already exists."
    : "No paper found on this page. We’ll check the PDF link when you download it.";
}

function reportFailure() {
  byId("notice").textContent = "Couldn’t load or save settings. Reopen Paper Rename to try again.";
}

for (const key of Object.keys(defaults)) {
  const input = byId(key);
  const property = input.type === "checkbox" ? "checked" : "value";
  input[property] = settings[key];
  input.addEventListener("change", async () => {
    try {
      await chrome.storage.local.set({ [key]: input[property] });
      settings[key] = input[property];
      await preview();
    } catch { reportFailure(); }
  });
}

byId("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(byId("name").textContent);
    byId("notice").textContent = "Filename copied.";
  } catch { byId("notice").textContent = "Clipboard unavailable. Select the filename and copy it manually."; }
});
preview().catch(reportFailure);
