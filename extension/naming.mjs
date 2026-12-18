export const defaults = { enabled: true, format: "year-author-title", online: true };

export function yearOf(value) {
  return String(value ?? "").match(/\b(?:1[5-9]\d{2}|20\d{2}|21\d{2})\b/)?.[0] || "";
}

export function familyName(author) {
  const name = String(author || "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name || /^(?:unknown|anonymous|n\/a|et al\.?)$/i.test(name)) return "";
  if (name.includes(",")) return name.split(",")[0].trim();
  if (/\b(?:group|consortium|collaboration|team|committee|organization|society)\b/i.test(name)) return name;
  if (/^\p{Script=Han}{2,4}$/u.test(name)) {
    return name.match(/^(?:欧阳|司马|上官|诸葛|夏侯|慕容|令狐|皇甫|尉迟|公孙|东方|宇文|司徒|歐陽|司馬|諸葛|東方|公孫)/u)?.[0] || [...name][0];
  }
  const words = name.replace(/\s+(?:jr|sr|ii|iii|iv)\.?$/i, "").split(" ");
  if (!/^[A-Z]\.?$/.test(words[0])) {
    while (words.length > 1 && /^(?:[A-Z]\.?|[A-Z]\.[A-Z]\.?)$/.test(words.at(-1))) words.pop();
  }
  let i = words.length - 1;
  while (i > 0 && /^(?:van|von|der|den|de|del|la|le|da|di|dos|du|al|ter|ten|bin)$/i.test(words[i - 1])) i--;
  return words.slice(i).join(" ");
}

function clean(text) {
  return String(text ?? "").normalize("NFC")
    .replace(/<\/?(?:[a-z]+:)?(?:b|i|em|sub|sup|strong|italic|bold|span|scp|math|mrow|mi|mn|mo)\b[^>]*>/gi, "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .replace(/[\\/:|]+/g, " - ").replace(/[<>"?*]/g, " ")
    .replace(/\s+/g, " ").replace(/^[. -]+|[. -]+$/g, "");
}

export function filename(paper, format = defaults.format) {
  const title = clean(paper?.title).replace(/\.pdf$/i, "").trim();
  if (!title || /^(?:untitled|pdf|full text|download|article|untitled document)$/i.test(title)) return "";
  const author = clean(paper.family || familyName(paper.author)).slice(0, 60);
  const year = yearOf(paper.year);
  const parts = format === "title" ? [title]
    : format === "author-year-title" ? [author, year, title] : [year, author, title];
  let stem = parts.filter(Boolean).join(" - ");
  if (/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(stem)) stem = "_" + stem;
  // Leave room for the extension and the browser's duplicate suffix on disk.
  const encoder = new TextEncoder();
  let bytes = 0;
  let result = "";
  for (const ch of stem) {
    bytes += encoder.encode(ch).length;
    if (bytes > 210) break;
    result += ch;
  }
  return result.replace(/[. ]+$/g, "") + ".pdf";
}

export function httpUrl(raw, base) {
  if (!raw || typeof raw !== "string" || raw.length > 8192) return "";
  try {
    const url = new URL(raw, base);
    if (!["http:", "https:"].includes(url.protocol) || url.password || url.username) return "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

export function isSupplement(raw) {
  let value = raw;
  try { value = decodeURIComponent(value); } catch { /* Keep the original string. */ }
  return /(?:^|[/?&=_ .-])(?:supp(?:l(?:ement(?:al|ary|s)?)?)?\d*|supporting(?:[-_ ]?information)?|suppl_file|suppinfo|mmc\d+|moesm\d+|esm\d*|si[_-]?\d*|s\d{3}|appendix|additional[-_ ]?file\d*|extended[-_ ]?data)(?:$|[/?&=_ .-])/i.test(value);
}

const alphaXivId = "liihfcjialakefgidmaadhajjikbjjab";
const alphaXivRoot = "chrome-extension://" + alphaXivId + "/";

export function viewerDownload(item) {
  if (item.incognito || !item.url) return false;
  if (item.url.startsWith("blob:" + alphaXivRoot)) return true;
  const reader = item.byExtensionId === alphaXivId || item.referrer?.startsWith(alphaXivRoot);
  return Boolean(reader && (item.url.startsWith("blob:") || item.url.startsWith("data:application/pdf")));
}

export function pdfDownload(item) {
  const fromViewer = viewerDownload(item);
  if (item.incognito || (!fromViewer && !httpUrl(item.url))) return false;
  const mime = (item.mime || "").split(";")[0].trim().toLowerCase();
  const name = (item.filename || "").split(/[\\/]/).pop();
  if (mime !== "application/pdf" && !((!mime || mime === "application/octet-stream") && /\.pdf$/i.test(name))) return false;
  const identifiers = fromViewer ? [name] : [item.url, item.finalUrl, name];
  return !identifiers.some(value => value && isSupplement(value));
}
