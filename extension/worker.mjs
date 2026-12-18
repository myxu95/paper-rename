import { defaults, filename, httpUrl, isSupplement, pdfDownload, viewerDownload } from "./naming.mjs";
import { citation, matchPaper, readerLink } from "./matching.mjs";
import { identifier, lookup } from "./lookup.mjs";

const ttl = 4 * 60 * 60 * 1000;
const active = new Map();
let writes = Promise.resolve();

async function recent() {
  const { records = [] } = await chrome.storage.session.get("records");
  return records.filter(record => Date.now() - record.stamp < ttl);
}

function remember(entry) {
  const update = writes.then(async () => {
    const records = (await recent()).filter(record => record.url !== entry.url);
    await chrome.storage.session.set({ records: [{ ...entry, stamp: Date.now() }, ...records.slice(0, 79)] });
  });
  writes = update.catch(error => console.warn("Paper Rename cache", error.message));
  return update;
}

async function resolvePaper(urls, referrer, preview, settings) {
  const links = [...new Set(urls.map(url => httpUrl(url)).filter(Boolean))];
  if (!settings.enabled || !links.length || links.some(isSupplement)) return null;
  await writes;
  const records = await recent();
  const saved = matchPaper(records.filter(r => r.paper.source === "page"), links, referrer, preview);
  if (saved && (saved.family || saved.author) && saved.year) return saved;
  if (!settings.online) return saved;
  const key = links.map(identifier).find(Boolean);
  if (!key) return saved;
  const cacheKey = key.type + ":" + key.id;
  const hit = records.find(r => r.url === cacheKey);
  if (hit) return hit.paper;
  if (!active.has(cacheKey)) {
    const request = lookup(key, AbortSignal.timeout(4000)).then(paper => {
      if (!filename(paper)) return null;
      void remember({ url: cacheKey, pdfs: [], paper });
      return paper;
    }).finally(() => active.delete(cacheKey));
    active.set(cacheKey, request);
  }
  try {
    return (await active.get(cacheKey)) || saved;
  } catch (error) {
    if (!saved) throw error;
    console.warn("Paper Rename lookup", error.message);
    return saved;
  }
}

async function receive(message, sender) {
  const settings = await chrome.storage.local.get(defaults);
  if (message.type === "citation" && settings.enabled && sender.tab && sender.frameId === 0 && !sender.tab.incognito) {
    const record = citation(sender.url, message.paper);
    if (record) await remember(record);
  }
  if (message.type === "preview" && sender.url === chrome.runtime.getURL("popup.html")) {
    return { paper: await resolvePaper([message.url], "", true, settings) };
  }
  return {};
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  receive(message, sender).then(reply, error => {
    console.warn("Paper Rename", error.message);
    reply({ error: true });
  });
  return true;
});

async function suggestName(item) {
  // A reader's temporary URL has no article ID. Capture the foreground tab
  // immediately and check it again after the asynchronous lookup.
  const fromReader = viewerDownload(item);
  const currentTab = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const tab = fromReader ? await currentTab() : null;
  const link = fromReader ? readerLink(tab, item.startTime) : "";
  if (fromReader && !link) return;
  const settings = await chrome.storage.local.get(defaults);
  const urls = fromReader ? [link] : [item.url, item.finalUrl];
  const paper = await resolvePaper(urls, item.referrer, false, settings);
  if (fromReader) {
    const latest = await currentTab();
    if (latest?.id !== tab.id || readerLink(latest, item.startTime) !== link) return;
  }
  const name = filename(paper, settings.format);
  return name ? { filename: name, conflictAction: "uniquify" } : undefined;
}

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (!pdfDownload(item)) {
    suggest();
    return;
  }
  // A broken storage call or a slow service must never hold the download open.
  const timeout = setTimeout(() => finish(), 4700);
  let done = false;
  function finish(result) {
    if (done) return;
    done = true;
    clearTimeout(timeout);
    if (result) suggest(result);
    else suggest();
  }
  suggestName(item).then(finish, error => {
    console.warn("Paper Rename download", error.message);
    finish();
  });
  return true;
});
