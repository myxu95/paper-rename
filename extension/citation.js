(() => {
  if (chrome.extension.inIncognitoContext || !document.head || document.contentType === "application/pdf") return;

  function scholarlyArticle() {
    for (const script of document.head.querySelectorAll('script[type="application/ld+json"]')) {
      if (script.textContent.length > 500000 || !script.textContent.includes("ScholarlyArticle")) continue;
      try {
        const data = JSON.parse(script.textContent);
        const articles = [data].flat().flatMap(obj => obj?.["@graph"] || obj)
          .filter(obj => [obj?.["@type"]].flat().includes("ScholarlyArticle"));
        if (articles.length === 1) return articles[0];
      } catch { /* Ignore malformed publisher markup. */ }
    }
    return null;
  }

  function readCitation() {
    const fields = new Map();
    for (const meta of document.head.querySelectorAll("meta[name][content]")) {
      const key = meta.name.toLowerCase();
      if (!/^(?:citation_|dc[.:]|dcterms[.:]|prism[.:])/.test(key)) continue;
      const value = meta.content.trim();
      if (value && !fields.has(key)) fields.set(key, [value]);
      else if (value && key === "citation_pdf_url") fields.get(key).push(value);
    }
    const first = (...keys) => keys.map(key => fields.get(key)?.[0]).find(Boolean);
    const structured = scholarlyArticle();
    if (!first("citation_title", "citation_doi", "citation_pdf_url", "prism.doi") && !structured) return;
    const title = first("citation_title", "dc.title", "dc:title") || structured?.headline || structured?.name;
    if (typeof title !== "string" || !title.trim()) return;
    const person = [structured?.author].flat()[0];
    const author = first("citation_author", "dc.creator", "dc:creator", "citation_authors")?.split(";")[0]
      || (typeof person === "string" ? person : person?.name);
    const year = first("citation_publication_date", "citation_date", "citation_year", "citation_online_date",
      "prism.publicationdate", "dc.date", "dc:date", "dcterms.issued") || structured?.datePublished;
    const pdfs = [...(fields.get("citation_pdf_url") || [])];
    for (const link of document.head.querySelectorAll('link[rel~="alternate"][type="application/pdf"][href]')) {
      pdfs.push(link.href);
    }
    for (const file of [structured?.encoding].flat()) {
      if (file?.encodingFormat === "application/pdf" && file.contentUrl) pdfs.push(file.contentUrl);
    }
    if (!pdfs.length) {
      // A single explicit full-text link is useful when a publisher omits citation_pdf_url.
      const links = [...document.querySelectorAll('a[href*="pdf" i], a[type="application/pdf"]')]
        .filter(a => /^(?:(?:view|download|full[ -]?text|get)\s+)?pdf(?:\s*\([^)]*\))?$/i.test(a.textContent.trim()))
        .map(a => a.href);
      if (new Set(links).size === 1) pdfs.push(links[0]);
    }
    return { title, author, family: person?.familyName, year, pdfs: pdfs.slice(0, 6) };
  }

  let previous = "";
  let enabled = false;
  function report() {
    if (!enabled || !chrome.runtime.id) return;
    const paper = readCitation();
    if (!paper) return;
    const key = JSON.stringify([location.href, paper]);
    if (key === previous) return;
    previous = key;
    chrome.runtime.sendMessage({ type: "citation", paper }).catch(error => console.warn("Paper Rename", error.message));
  }
  function setEnabled(value) {
    enabled = value;
    previous = "";
    if (enabled) report();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.enabled) setEnabled(changes.enabled.newValue ?? true);
  });
  chrome.storage.local.get({ enabled: true }).then(settings => setEnabled(settings.enabled));
  let timer;
  new MutationObserver(changes => {
    if (!enabled || !changes.some(c => c.target.nodeName === "META" || [...c.addedNodes].some(n => n.nodeName === "META"))) return;
    clearTimeout(timer);
    timer = setTimeout(report, 150);
  }).observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] });
  window.addEventListener("pageshow", event => { if (event.persisted && enabled) setEnabled(true); });
})();
