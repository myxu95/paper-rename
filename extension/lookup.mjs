import { httpUrl, isSupplement, yearOf } from "./naming.mjs";

// Only send a validated identifier to a fixed endpoint. Never pass through a URL.
export function identifier(raw) {
  const href = httpUrl(raw);
  if (!href || isSupplement(href)) return null;
  const { hostname, pathname, searchParams } = new URL(href);
  let path;
  try { path = decodeURIComponent(pathname); } catch { return null; }
  const host = domain => hostname === domain || hostname.endsWith("." + domain);
  if (host("arxiv.org")) {
    const id = path.match(/^\/pdf\/((?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?)(?:\.pdf)?\/?$/i)?.[1];
    if (id) return { type: "arxiv", id };
  }
  if (host("ncbi.nlm.nih.gov") || host("europepmc.org")) {
    const id = path.match(/\/(?:articles?|med)\/(PMC\d+)\/pdf(?:\/|$)/i)?.[1]
      || (searchParams.get("pdf") === "render" && path.match(/\/(PMC\d+)\/?$/i)?.[1]);
    if (id) return { type: "pmc", id: id.toUpperCase() };
  }
  if (host("nature.com")) {
    const slug = path.match(/^\/articles\/([a-z][a-z0-9-]{3,60})\.pdf$/i)?.[1];
    if (slug) return { type: "doi", id: "10.1038/" + slug };
  }
  if (hostname === "pubs.acs.org" && path.includes("/article-pdf/")) {
    const embedded = path.match(/\/doi\/(10\.1021\/[a-z0-9.-]+)\/\d+\/[^/]+\.pdf$/i)?.[1];
    if (embedded) return { type: "doi", id: embedded.toLowerCase() };
    // ACS also serves PDFs under a journal code with a compact manuscript number.
    const stem = path.split("/").pop().toLowerCase().match(/^([a-z][a-z.]+?)(\d[a-z]\d{5})\.pdf$/);
    if (stem) {
      const [, prefix, number] = stem;
      const journal = path.split("/")[1].toLowerCase();
      if ((journal === "ancac3" || journal === "anc3") && prefix === "nn") {
        return { type: "doi", id: "10.1021/acsnano." + number };
      }
      if (journal === "jacsat" && prefix === "ja") return { type: "doi", id: "10.1021/jacs." + number };
      if (/^(?:acs\.)?[a-z]{2,18}\.$/.test(prefix)) return { type: "doi", id: "10.1021/" + prefix + number };
    }
  }
  const query = searchParams.get("doi") || (host("plos.org") && searchParams.get("id"));
  let doi = path.match(/\/(10\.\d{4,9}\/[^/]+)\/?$/i)?.[1] || query;
  if (!doi) return null;
  doi = doi.replace(/\.pdf$/i, "");
  if (host("biorxiv.org") || host("medrxiv.org")) {
    doi = doi.replace(/(?:v\d+)?\.full$/i, "");
  }
  if (!/^10\.\d{4,9}\/[a-z0-9][a-z0-9._;()-]{0,149}$/i.test(doi) || isSupplement(doi)) return null;
  return { type: "doi", id: doi.toLowerCase() };
}

function decodeText(text) {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—" };
  return String(text || "").replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (raw, key) => {
    if (!key.startsWith("#")) return Object.hasOwn(entities, key) ? entities[key] : raw;
    const n = key[1] === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
}

function arxivRecord(html, id) {
  // Service workers have no DOMParser. Read only the citation tags in arXiv's head.
  const fields = new Map();
  for (const [tag] of html.split(/<\/head>/i, 1)[0].matchAll(/<meta\s+[^>]+>/gi)) {
    const attributes = Object.fromEntries([...tag.matchAll(/\b(name|content)\s*=\s*(["'])(.*?)\2/gis)]
      .map(([, key, , value]) => [key.toLowerCase(), decodeText(value)]));
    if (!fields.has(attributes.name)) fields.set(attributes.name, attributes.content);
  }
  const pdf = identifier(fields.get("citation_pdf_url"));
  if (pdf?.type !== "arxiv" || pdf.id.replace(/v\d+$/, "") !== id.replace(/v\d+$/, "")) return null;
  return { title: fields.get("citation_title"), author: fields.get("citation_author"),
    year: yearOf(fields.get("citation_date")), source: "arXiv" };
}

export async function lookup({ type, id }, signal, request = fetch) {
  const options = { signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" };
  let endpoint;
  if (type === "doi") endpoint = "https://api.crossref.org/works/" + encodeURIComponent(id);
  else if (type === "arxiv") endpoint = "https://arxiv.org/abs/" + id;
  else if (type === "pmc") endpoint = "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=PMCID%3A" + id + "&resultType=core&pageSize=1&format=json";
  else throw new Error("Unsupported identifier");
  const response = await request(endpoint, options);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(type + " HTTP " + response.status);
  if (type === "arxiv") return arxivRecord(await response.text(), id);
  const data = await response.json();
  if (type === "pmc") {
    const paper = data.resultList?.result?.[0];
    if (paper?.pmcid !== id) return null;
    return { title: paper.title, family: paper.authorList?.author?.[0]?.lastName,
      year: yearOf(paper.pubYear), source: "Europe PMC" };
  }
  const paper = data.message;
  if (paper?.DOI?.toLowerCase() !== id.toLowerCase()) return null;
  const date = paper.published || paper["published-print"] || paper["published-online"] || paper.issued;
  return { title: decodeText(paper.title?.[0]), family: paper.author?.[0]?.family || paper.author?.[0]?.name,
    year: yearOf(date?.["date-parts"]?.[0]?.[0]), source: "Crossref" };
}
