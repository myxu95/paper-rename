import test from "node:test";
import assert from "node:assert/strict";
import { familyName, filename, httpUrl, pdfDownload } from "../extension/naming.mjs";
import { citation, matchPaper, readerLink } from "../extension/matching.mjs";
import { identifier, lookup } from "../extension/lookup.mjs";

const page = "https://publisher.example/article";
const pdf = page + ".pdf";
const meta = { title: "A paper", author: "Jumper, John", year: "2021/07/15", pdfs: ["/article.pdf#page=2"] };
const item = { url: pdf, filename: "random.pdf", mime: "application/pdf" };

test("default and alternative formats, including partial metadata", () => {
  assert.equal(filename(meta), "2021 - Jumper - A paper.pdf");
  assert.equal(filename(meta, "author-year-title"), "Jumper - 2021 - A paper.pdf");
  assert.equal(filename(meta, "title"), "A paper.pdf");
  assert.equal(filename({ title: "A paper.pdf", year: "2021" }), "2021 - A paper.pdf");
  assert.equal(filename({ author: "Jumper" }), "");
  assert.equal(filename(null), "");
});

test("first author spellings, surname particles and structured overrides", () => {
  for (const [name, expected] of [["Jumper, John", "Jumper"], ["John Jumper", "Jumper"],
    ["Jumper J.", "Jumper"], ["John LI", "LI"], ["J. van der Meer", "van der Meer"],
    ["王小明", "王"], ["欧阳明", "欧阳"], ["Research Group", "Research Group"]]) {
    assert.equal(familyName(name), expected);
  }
  assert.equal(filename({ ...meta, family: "De La Cruz" }), "2021 - De La Cruz - A paper.pdf");
});

test("unsafe path characters, bidi overrides, markup and long Unicode titles", () => {
  const name = filename({ title: "../A\\B: <i>Test</i>*? | \u202e" + "中文🧬".repeat(100) });
  assert.doesNotMatch(name, /[\\/:<>*?|"\u202e\ufffd]|^\./);
  assert.ok(Buffer.byteLength(name) <= 214);
  assert.match(name, /\.pdf$/);
  assert.equal(filename({ title: "CON" }), "_CON.pdf");
});

test("only PDF downloads in normal browser windows are eligible", () => {
  assert.equal(pdfDownload(item), true);
  assert.equal(pdfDownload({ ...item, mime: "application/octet-stream" }), true);
  for (const override of [{ mime: "text/html" }, { mime: "", filename: "a.zip" },
    { url: "file:///private/a.pdf" }, { url: "blob:https://a.org/id" }, { incognito: true }]) {
    assert.equal(pdfDownload({ ...item, ...override }), false);
  }
});

test("reader extensions can submit identifiable HTTP PDFs for matching", () => {
  const url = "https://pubs.acs.org/ancac3/article-pdf/19/36/32183/42252313/nn5c06170.pdf";
  assert.equal(pdfDownload({ ...item, url, byExtensionId: "reader" }), true);
  assert.deepEqual(identifier(url + "?download=1"), { type: "doi", id: "10.1021/acsnano.5c06170" });
  assert.equal(identifier(url.replace("pubs.acs.org", "example.com")), null);
  assert.equal(identifier(url.replace("ancac3", "unknown")), null);
  assert.equal(identifier(url.replace(".pdf", "_si_001.pdf")), null);
  assert.equal(identifier(url.replace("nn5c06170", "acsnano.5c06170")).id, "10.1021/acsnano.5c06170");
  assert.equal(identifier("https://pubs.acs.org/jacsat/article-pdf/doi/10.1021/jacs.6c11755/68720630/jacs.6c11755.pdf").id, "10.1021/jacs.6c11755");
});

test("only alphaXiv PDF blobs can use a supported foreground paper URL", () => {
  const blob = { ...item, url: "blob:chrome-extension://liihfcjialakefgidmaadhajjikbjjab/test" };
  assert.ok(pdfDownload(blob));
  assert.equal(pdfDownload({ ...blob, incognito: true }), false);
  assert.equal(pdfDownload({ ...blob, url: "blob:chrome-extension://other/test" }), false);
  assert.equal(pdfDownload({ ...blob, mime: "image/png" }), false);
  const tab = { active: true, url: "https://arxiv.org/pdf/1706.03762", lastAccessed: 1000 };
  const start = new Date(2000).toISOString();
  assert.equal(readerLink(tab, start), tab.url);
  for (const change of [{ incognito: true }, { active: false }, { pendingUrl: pdf }, { lastAccessed: 3000 },
    { url: "https://arxiv.org/abs/1706.03762" }, { url: "https://example.org/10.1000/abc.pdf" }, { url: undefined }]) {
    assert.equal(readerLink({ ...tab, ...change }, start), "");
  }
});

test("exclude supplement links, redirect targets and suggested names", () => {
  for (const file of ["supplement.pdf", "paper_MOESM1_ESM.pdf", "abc_mmc1.pdf", "si_001.pdf",
    "paper.s001.pdf", "Supplementary%20Information.pdf", "foo-suppl2.pdf"]) {
    assert.equal(pdfDownload({ ...item, filename: file }), false, file);
    assert.equal(pdfDownload({ ...item, finalUrl: page + "/" + file }), false, file);
  }
});

test("exact URL matching does not borrow metadata across tabs, supplements or query strings", () => {
  const a = citation(page, meta);
  const b = citation(page + "2", { ...meta, title: "Second", pdfs: ["/two.pdf"] });
  assert.deepEqual(a.pdfs, [pdf]);
  assert.equal(matchPaper([b, a], [pdf], page).title, "A paper");
  assert.equal(matchPaper([a, b], [page + "/other.pdf", pdf], "").title, "A paper");
  assert.equal(matchPaper([a, b], [page + "/other.pdf"], page), null);
  assert.equal(matchPaper([a], [pdf + "?id=42"], page), null);
  assert.equal(matchPaper([a], [page], "", true).title, "A paper");
  assert.equal(matchPaper([a], [page], ""), null);
  assert.equal(matchPaper([a, { ...b, pdfs: [pdf] }], [pdf], ""), null);
});

test("an unrelated page cannot name a third-party download", () => {
  const record = citation("https://other.example/", { ...meta, pdfs: [pdf] });
  assert.equal(matchPaper([record], [pdf], ""), null);
  assert.equal(matchPaper([record], [pdf], "https://other.example/").title, "A paper");
  assert.equal(citation(page, { title: "Not a citation", pdfs: [pdf] }), null);
  assert.equal(httpUrl("https://someone:pw@example.org/a.pdf"), "");
});

test("resolve public DOI, preprint and PMC identifiers from PDF paths", () => {
  for (const [url, expected] of [
    ["https://www.nature.com/articles/s41586-021-03819-2.pdf", "10.1038/s41586-021-03819-2"],
    ["https://pubs.acs.org/doi/pdf/10.1021/ja1234?download=true", "10.1021/ja1234"],
    ["https://example.org/10.1186%2Fs1234-ABC.pdf", "10.1186/s1234-abc"],
    ["https://www.biorxiv.org/content/10.1101/2021.12.01.470724v2.full.pdf", "10.1101/2021.12.01.470724"],
    ["https://journals.plos.org/a/file?id=10.1371%2Fjournal.pone.123&type=printable", "10.1371/journal.pone.123"],
    ["https://arxiv.org/pdf/1706.03762v7.pdf", "1706.03762v7"],
    ["https://arxiv.org/pdf/hep-th/9901001", "hep-th/9901001"],
    ["https://pmc.ncbi.nlm.nih.gov/articles/PMC8371605/pdf/41586_2021_Article_3819.pdf", "PMC8371605"]
  ]) assert.equal(identifier(url)?.id, expected, url);
  for (const url of ["https://notarxiv.org/pdf/1706.03762", pdf, page + "/%ZZ", page + "?doi=10.1016/x%3Ftoken%3Dsecret"]) {
    assert.equal(identifier(url), null);
  }
});

test("lookup excludes URL secrets, cookies and referrers and checks the returned DOI", async () => {
  const key = identifier("https://example.org/doi/pdf/10.1021/ja1234?token=private#secret");
  const result = await lookup(key, undefined, async (url, opts) => {
    assert.equal(url, "https://api.crossref.org/works/10.1021%2Fja1234");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.referrerPolicy, "no-referrer");
    assert.equal(opts.redirect, "error");
    return Response.json({ message: { DOI: key.id, title: ["A &amp; B"], author: [{ family: "Lee" }],
      published: { "date-parts": [[2025, 2]] } } });
  });
  assert.equal(filename(result), "2025 - Lee - A & B.pdf");
  assert.equal(await lookup(key, undefined, async () => Response.json({ message: { DOI: "10.1234/other" } })), null);
  assert.equal(await lookup(key, undefined, async () => new Response(null, { status: 404 })), null);
  await assert.rejects(lookup(key, undefined, async () => new Response(null, { status: 503 })), /HTTP 503/);
});

test("arXiv and PMC parse first-author and date metadata", async () => {
  const arxiv = identifier("https://arxiv.org/pdf/1706.03762");
  const paper = await lookup(arxiv, undefined, async () => new Response(
    '<meta name="citation_pdf_url" content="https://arxiv.org/pdf/1706.03762">' +
    '<meta content="Sample &amp; test" name="citation_title"><meta name="citation_date" content="2017/06/12">' +
    '<meta name="citation_author" content="Vaswani, Ashish"><meta name="citation_author" content="Other">'));
  assert.equal(filename(paper), "2017 - Vaswani - Sample & test.pdf");
  const pmc = await lookup({ type: "pmc", id: "PMC1234" }, undefined, async () => Response.json({
    resultList: { result: [{ pmcid: "PMC1234", pubYear: "2020", title: "Study.", authorList: { author: [{ lastName: "Liu" }] } }] }
  }));
  assert.equal(filename(pmc), "2020 - Liu - Study.pdf");
});
