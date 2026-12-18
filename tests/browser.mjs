import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";

const executable = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = mkdtempSync("/tmp/paper-rename-");
const downloads = join(root, "downloads");
const profile = join(root, "profile");
mkdirSync(downloads);
mkdirSync(join(profile, "Default"), { recursive: true });
writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({
  profile: { default_content_setting_values: { automatic_downloads: 1 } },
  plugins: { always_open_pdf_externally: !process.env.VIEWER },
  download: { default_directory: downloads, prompt_for_download: false }
}));
console.log("Temporary profile and downloads", root);

function pdfFixture() {
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>"
  ];
  for (const [i, body] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, "0") + " 00000 n \n");
    pdf += (i + 1) + " 0 obj\n" + body + "\nendobj\n";
  }
  const start = pdf.length;
  return pdf + "xref\n0 4\n0000000000 65535 f \n" + offsets.join("") +
    "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" + start + "\n%%EOF\n";
}

const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/article") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<!doctype html><meta name="citation_title" content="Study of A &amp; B">' +
      '<meta name="citation_author" content="John Jumper"><meta name="citation_date" content="2021/08">' +
      '<meta name="citation_pdf_url" content="/article.pdf"><meta name="citation_pdf_url" content="/view.pdf"><title>Article</title>' +
      '<a id="paper" href="/article.pdf">PDF</a><a id="extra" href="/supplement.pdf">Supplement</a>' +
      '<a id="other" href="/unrelated.pdf">Other paper</a>');
  } else if (path === "/second") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<!doctype html><head><script type="application/ld+json">' +
      JSON.stringify({ "@type": "ScholarlyArticle", headline: "Another paper", datePublished: "2022-01-01",
        author: [{ familyName: "Liu" }], encoding: { encodingFormat: "application/pdf", contentUrl: "/other.pdf" } }) +
      '</script></head><body><a href="/other.pdf">PDF</a></body>');
  } else if (path.endsWith(".pdf")) {
    res.setHeader("Content-Type", "application/pdf");
    const disposition = path === "/view.pdf" ? "inline" : "attachment";
    res.setHeader("Content-Disposition", disposition + '; filename="' + path.split("/").pop() + '"');
    res.end(pdfFixture());
  } else {
    res.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;

// The debugging pipe only connects to this disposable, headless Chrome process.
const chrome = spawn(executable, ["--user-data-dir=" + profile, "--headless=new", "--no-first-run",
  "--no-default-browser-check", "--no-proxy-server", "--disable-background-networking",
  "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
chrome.stderr.on("data", chunk => { if (process.env.DEBUG_CHROME) process.stderr.write(chunk); });
let seq = 0;
let buffer = "";
const pending = new Map();
const eventHandlers = new Map();
function call(method, params = {}, sessionId) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Chrome timeout " + method)), 12000);
    pending.set(id, msg => {
      clearTimeout(timer);
      if (msg.error) reject(new Error(method + " " + msg.error.message));
      else resolve(msg.result);
    });
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
}
chrome.stdio[4].setEncoding("utf8");
chrome.stdio[4].on("data", chunk => {
  const parts = (buffer + chunk).split("\0");
  buffer = parts.pop();
  for (const part of parts) {
    const msg = JSON.parse(part);
    if (msg.method) eventHandlers.get(msg.method)?.(msg.params, msg.sessionId);
    if (msg.id) {
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
  }
});
async function evaluate(session, expression) {
  const out = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session);
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || expression);
  return out.result.value;
}
async function waitFor(check, label) {
  for (let i = 0; i < 80; i++) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error("Timeout " + label + " / files " + JSON.stringify(readdirSync(downloads)));
}
async function attach(targetId) {
  return (await call("Target.attachToTarget", { targetId, flatten: true })).sessionId;
}
async function checkDownload(session, expression, expected) {
  await evaluate(session, expression);
  await waitFor(() => readdirSync(downloads).includes(expected), expected);
  console.log("Saved", expected);
}

try {
  console.log((await call("Browser.getVersion")).product);
  const { id } = await call("Extensions.loadUnpacked", { path: resolve("extension") });
  const worker = await waitFor(async () => (await call("Target.getTargets")).targetInfos
    .find(t => t.type === "service_worker" && t.url.includes(id)), "worker startup");
  const background = await attach(worker.targetId);
  await waitFor(() => evaluate(background, "Boolean(globalThis.chrome?.storage?.session)"), "Chrome APIs");
  const { targetId } = await call("Target.createTarget", { url: base + "/article" });
  const page = await attach(targetId);
  await waitFor(() => evaluate(background, 'chrome.storage.session.get("records").then(x => x.records?.length)'), "page citation");
  const second = await call("Target.createTarget", { url: base + "/second", background: true });
  const secondPage = await attach(second.targetId);
  await waitFor(() => evaluate(background, 'chrome.storage.session.get("records").then(x => x.records.length === 2)'), "second citation");
  await checkDownload(page, 'document.querySelector("#paper").click()', "2021 - Jumper - Study of A & B.pdf");
  await checkDownload(secondPage, 'document.querySelector("a").click()', "2022 - Liu - Another paper.pdf");
  await checkDownload(page, 'document.querySelector("#paper").click()', "2021 - Jumper - Study of A & B (1).pdf");
  await checkDownload(page, 'document.querySelector("#extra").click()', "supplement.pdf");
  await checkDownload(page, 'document.querySelector("#other").click()', "unrelated.pdf");
  // Reproduce a PDF viewer calling the downloads API with a proposed filename.
  await checkDownload(background, 'chrome.downloads.download({url: "' + base + '/other.pdf",filename: "reader.pdf"})',
    "2022 - Liu - Another paper (1).pdf");
  await evaluate(background, "chrome.storage.local.set({ enabled: false })");
  await checkDownload(page, 'document.querySelector("#paper").click()', "article.pdf");
  await evaluate(background, "chrome.storage.local.set({ enabled: true, format: 'title' })");
  await checkDownload(page, 'document.querySelector("#paper").click()', "Study of A & B.pdf");
  await evaluate(background, "chrome.storage.local.set({ online: false })");
  await checkDownload(page, 'location.href = "/doi/pdf/10.1038/s41586-021-03819-2.pdf?token=test"', "s41586-021-03819-2.pdf");
  await evaluate(background, "chrome.storage.local.clear()");
  if (process.env.LIVE) {
    await checkDownload(page, 'location.href = "/doi/pdf/10.1038/s41586-021-03819-2.pdf?token=test"',
      "2021 - Jumper - Highly accurate protein structure prediction with AlphaFold.pdf");
    // Keep the publisher URL and real Crossref lookup, but serve a local PDF fixture.
    const acs = process.env.ACS_TEST_URL || "https://pubs.acs.org/ancac3/article-pdf/19/36/32183/42252313/nn5c06170.pdf";
    const expected = process.env.ACS_TEST_NAME || "2025 - Wee - Intercalation of Transition Metals into MXenes - Impact on Electronic and Pseudocapacitive Properties.pdf";
    assert.equal(new URL(acs).origin, "https://pubs.acs.org");
    let intercepted = false;
    eventHandlers.set("Fetch.requestPaused", ({ requestId, request }, session) => {
      assert.equal(request.url, acs);
      intercepted = true;
      return call("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [
        { name: "Content-Type", value: "application/pdf" },
        { name: "Content-Disposition", value: "attachment; filename=" + acs.split("/").pop() }
      ], body: Buffer.from(pdfFixture()).toString("base64") }, session);
    });
    await call("Fetch.enable", { patterns: [{ urlPattern: acs }] }, page);
    await checkDownload(page, "location.href = " + JSON.stringify(acs), expected);
    assert.ok(intercepted);
    await call("Fetch.disable", {}, page);
    eventHandlers.delete("Fetch.requestPaused");
  }
  const tab = (await call("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos.find(t => t.url === base + "/article");
  await call("Extensions.triggerAction", { id, targetId: tab.targetId });
  const panel = await waitFor(async () => (await call("Target.getTargets")).targetInfos
    .find(t => t.url === "chrome-extension://" + id + "/popup.html"), "action popup");
  const popup = await attach(panel.targetId);
  await waitFor(() => evaluate(popup, 'document.getElementById("name")?.textContent.includes("Study of A")'), "popup preview");
  assert.equal(await evaluate(popup, 'document.getElementById("name").textContent'), "2021 - Jumper - Study of A & B.pdf");
  assert.equal(await evaluate(popup, "document.documentElement.lang"), "en");
  assert.equal(await evaluate(popup, 'document.getElementById("source").textContent'), "Article page");
  assert.equal(await evaluate(popup, "document.documentElement.scrollWidth <= innerWidth"), true);
  await delay(250);
  const shot = await call("Page.captureScreenshot", {}, popup);
  writeFileSync(join(root, "preview.png"), Buffer.from(shot.data, "base64"));
  await evaluate(popup, 'document.getElementById("online").click()');
  await waitFor(() => evaluate(background, 'chrome.storage.local.get("online").then(x => x.online === false)'), "online setting persisted");
  await evaluate(popup, 'document.getElementById("online").click()');
  await waitFor(() => evaluate(background, 'chrome.storage.local.get("online").then(x => x.online === true)'), "online setting restored");
  console.log("Popup preview OK");
  if (process.env.LIVE && !process.env.VIEWER) {
    await checkDownload(page, 'location.href = "https://arxiv.org/pdf/1706.03762"',
      "2017 - Vaswani - Attention Is All You Need.pdf");
    assert.equal(readFileSync(join(downloads, "2017 - Vaswani - Attention Is All You Need.pdf")).subarray(0, 5).toString(), "%PDF-");
    const publicPage = "https://www.nature.com/articles/s41586-021-03819-2";
    const target = await call("Target.createTarget", { url: publicPage });
    const record = await waitFor(() => evaluate(background,
      'chrome.storage.session.get("records").then(({records}) => records.find(r => r.url === "' + publicPage + '"))'), "Nature citation");
    console.log("Live page", record);
    assert.ok(record.pdfs.includes(publicPage + ".pdf"));
    const liveTab = (await call("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos.find(t => t.url === publicPage);
    await call("Extensions.triggerAction", { id, targetId: liveTab.targetId });
    const livePanel = await waitFor(async () => (await call("Target.getTargets")).targetInfos
      .find(t => t.url === "chrome-extension://" + id + "/popup.html"), "live popup");
    const livePopup = await attach(livePanel.targetId);
    await waitFor(() => evaluate(livePopup, 'document.getElementById("name")?.textContent.includes("2021 - Jumper")'), "Nature preview");
    await delay(350);
    const screenshot = await call("Page.captureScreenshot", {}, livePopup);
    writeFileSync(join(root, "nature.png"), Buffer.from(screenshot.data, "base64"));
    await call("Target.closeTarget", { targetId: target.targetId });
  }
  if (process.env.VIEWER) {
    // Record what the extension submits before the native Save As dialog.
    await call("Debugger.enable", {}, background);
    const lineNumber = readFileSync("extension/worker.mjs", "utf8").split("\n")
      .findIndex(line => line.includes("if (result) suggest(result)"));
    const bp = await call("Debugger.setBreakpointByUrl", {
      url: worker.url, lineNumber, condition: "(globalThis.lastSuggestion = result || null, false)"
    }, background);
    assert.ok(bp.locations.length, "Worker log point not bound");
    await checkDownload(page, 'document.querySelector("#paper").click()', "2021 - Jumper - Study of A & B (2).pdf");
    const suggested = await evaluate(background, "globalThis.lastSuggestion");
    assert.equal(suggested.filename, "2021 - Jumper - Study of A & B.pdf");
    await evaluate(background, "delete globalThis.lastSuggestion");
    const viewer = await attach((await call("Target.createTarget", { url: base + "/view.pdf" })).targetId);
    await delay(1200);
    const preview = await call("Page.captureScreenshot", {}, viewer);
    writeFileSync(join(root, "viewer.png"), Buffer.from(preview.data, "base64"));
    const x = await evaluate(viewer, "innerWidth - 104");
    for (const type of ["mousePressed", "mouseReleased"]) {
      await call("Input.dispatchMouseEvent", { type, x, y: 28, button: "left", clickCount: 1 }, viewer);
    }
    await delay(1600);
    console.log("Viewer saves", await evaluate(background,
      'chrome.downloads.search({}).then(list => list.filter(d => d.url.includes("view.pdf")).map(d=>[d.filename,d.state,d.error,d.mime,d.byExtensionId]))'));
    assert.deepEqual(await evaluate(background, "globalThis.lastSuggestion"), suggested);
    console.log("Viewer filename suggestion OK");
  }
} finally {
  server.close();
  await call("Browser.close").catch(() => chrome.kill());
}
