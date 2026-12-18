![Paper Rename turns 1706.03762.pdf into 2017 - Vaswani - Attention Is All You Need.pdf](docs/banner.svg)

<p align="center">
  <a href="https://github.com/myxu95/paper-rename/archive/refs/heads/main.zip"><strong>Download ZIP</strong></a>
  &nbsp; · &nbsp; <a href="#install-in-chrome">Install</a>
  &nbsp; · &nbsp; <a href="#filename-formats">Filename formats</a>
  &nbsp; · &nbsp; <a href="#privacy">Privacy</a>
  &nbsp; · &nbsp; <a href="#troubleshooting">Troubleshooting</a>
</p>

Click a paper’s usual **Download PDF** button. Paper Rename suggests a filename using the publication year, the first author’s surname, and the title. It leaves existing files alone. Chrome adds a number if a name is already taken.

## Install in Chrome

<img align="right" width="282" src="docs/preview.png" alt="Paper Rename showing the filename for the AlphaFold paper, the format selector, and the online lookup switch">

1. [Download the ZIP](https://github.com/myxu95/paper-rename/archive/refs/heads/main.zip) and extract it somewhere you’ll keep it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the **`extension`** folder inside the extracted project. It contains `manifest.json`.
4. Refresh any paper tabs you already had open. Download a PDF as usual.

**Try it** with [a Nature article](https://www.nature.com/articles/s41586-021-03819-2) or [a direct arXiv PDF](https://arxiv.org/pdf/1706.03762). Click the toolbar icon to preview the name, copy it, or pause automatic renaming.

**Updating an existing install?** Keep the extension in the same folder, click its reload icon on `chrome://extensions`, and refresh the article tab.

<br clear="both">

## Filename formats

Select a format in the popup. The preview updates immediately.

| Format | Example |
| --- | --- |
| **Year first** · default | `2017 - Vaswani - Attention Is All You Need.pdf` |
| Author first | `Vaswani - 2017 - Attention Is All You Need.pdf` |
| Title only | `Attention Is All You Need.pdf` |

Missing years or authors are omitted. When the publisher supplies only a full name, surname detection can be imperfect. The extension removes unsafe path characters and shortens very long names.

## How it finds the paper

- **From an article page** — The extension reads citation tags and structured article data, then matches the download against the paper’s PDF links. You can keep several papers open at once.
- **From a direct PDF link** — With **Online lookup** enabled, it can resolve a DOI, arXiv ID, or PMC ID. It also recognizes certain Nature, ACS Nano, and JACS links that omit the full DOI.
- **From alphaXiv** — Some downloads arrive as `paper.pdf` with a temporary link. Keep the paper tab in front while the download starts. Paper Rename checks the tab’s PDF address before and after lookup. It skips the rename if the tab or address changes.
- **When the match is uncertain** — The original filename stays in place if the extension cannot establish a title. Recognizable supplements, local files, incognito downloads, and non-PDF downloads are skipped.

## Privacy

**Online lookup is on by default.** Turn it off to rely on article pages alone. The extension never reads or uploads PDF contents.

| Access | Purpose |
| --- | --- |
| HTTP and HTTPS pages | Read citation metadata and PDF links on publisher sites. The content script runs in top-level pages across sites. |
| Downloads | Suggest a name before Chrome saves the file. |
| Active tab | Show the current paper when you open the popup. |
| Publisher sites | For temporary alphaXiv downloads only, check the active PDF URL on ACS Publications, arXiv, Nature, PubMed Central, bioRxiv, or medRxiv. A recognizable identifier is required. |
| Storage | Save preferences locally. Keep up to 80 records, including matching URLs, in session memory. Records older than four hours are ignored. |
| Crossref, arXiv, Europe PMC | Look up a public identifier without sending the download URL, page referrer, or browser cookies. The service receives the identifier and your IP address. |

## Troubleshooting

<details>
<summary><strong>The PDF still has its original filename.</strong></summary>

Check that **Auto-rename** is on. Refresh the article page and open the popup. **Example filename** means the current page has no match. For direct PDFs, enable **Online lookup** and check whether the URL contains a supported identifier.

If your reader uses an unsupported temporary URL or a custom save dialog, try Chrome’s built-in PDF viewer or use **Copy filename** in the popup. Another download extension may also override the suggested name.
</details>

<details>
<summary><strong>The preview looks right, but the saved name differs.</strong></summary>

A preview describes the article page. The download still needs a matching PDF link or a recognized identifier. A publisher may send the file through a temporary URL. Chrome’s Save As dialog also lets you edit the suggested filename.
</details>

## Development

The extension uses Manifest V3 and runs directly from [`extension/`](extension). No build step or npm packages are required. Tests use Node.js 22 and a separate, temporary Chrome profile.

```sh
# Optional isolated environment
mamba env create --file environment.yml
mamba activate paper-rename

node --test tests/paper.test.mjs
node tests/browser.mjs
VIEWER=1 node tests/browser.mjs
LIVE=1 node tests/browser.mjs
sh scripts/01_package.sh
```

Set `CHROME_BIN` to your Chrome executable outside the default macOS installation. The browser tests were run on Chrome 159. The viewer test checks the suggested name before the native Save As dialog, which headless Chrome cancels. The live test contacts public metadata services, downloads an arXiv sample, reads a Nature article page, and serves a local PDF fixture for an ACS URL.

The packaging script writes a versioned ZIP to `results/` and stops if it already exists.

[Chrome downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads#event-onDeterminingFilename) · [Citation metadata](https://scholar.google.com/intl/en/scholar/inclusion.html) · [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)
