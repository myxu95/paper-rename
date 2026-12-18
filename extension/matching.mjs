import { filename, httpUrl, isSupplement, yearOf } from "./naming.mjs";

const field = value => typeof value === "string" ? value.trim().slice(0, 1024) : "";

export function citation(page, input) {
  const url = httpUrl(page);
  if (!url || !input || !Array.isArray(input.pdfs)) return null;
  const paper = { title: field(input.title), author: field(input.author), family: field(input.family),
    year: yearOf(field(input.year)), source: "page" };
  if (!filename(paper) || (!paper.author && !paper.family && !paper.year)) return null;
  const pdfs = input.pdfs.slice(0, 6).map(raw => httpUrl(raw, url))
    .filter(link => link && link !== url && !isSupplement(link));
  return { url, pdfs, paper };
}

export function matchPaper(records, links, referrer, preview = false) {
  const origin = httpUrl(referrer) && new URL(referrer).origin;
  for (const link of links) {
    const matches = records.filter(record => {
      if (preview && record.url === link) return true;
      if (!record.pdfs.includes(link)) return false;
      // An unrelated site must not be able to set names for other origins.
      const publisher = new URL(record.url).origin;
      return publisher === new URL(link).origin || publisher === origin;
    });
    if (!matches.length) continue;
    if (new Set(matches.map(m => filename(m.paper))).size !== 1) return null;
    return matches[0].paper;
  }
  return null;
}
