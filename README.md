# 🔬 Link Dissector

**Free tool to scan URLs (PDFs, web pages) and extract specific references.**

No data stored. No sign-up required. 100% client-side processing.

## What It Does

Link Dissector reads URLs from a CSV or pasted list, fetches each page via [Jina Reader](https://jina.ai/reader/), and extracts:
1. **Content Title** — article/paper title
2. **Matching References** — any URLs or text mentioning your search terms (e.g., `omnicalculator.com`)

## Live Demo

**[Link Dissector](https://abdulrafaymoeen.github.io/linkdissector)**

## Features

- 📄 **CSV Upload** — upload a Google Sheets export, auto-detects URL column
- 📋 **Paste URLs** — paste one or more URLs directly
- 🔍 **Configurable Search** — search for any domain, URL, or text
- ⚡ **Real-time Results** — each URL result appears as it completes
- 🔒 **Paywall Detection** — separate column for paywalled content
- ❌ **Error Tracking** — separate column for fetch errors
- 📥 **Export** — download results as CSV or XLSX
- 👁 **Content Preview** — view extracted text for each URL
- 🛡 **Privacy** — all processing happens in your browser via Jina Reader API

## How to Use

1. Open the site
2. Enter search terms (default: `omnicalculator.com, Omni Calculator`)
3. Paste URLs or upload a CSV
4. Click **Process URLs**
5. Watch results appear in real-time
6. Export as CSV or XLSX

## Google Sheets Integration

For automatic processing of URLs in Google Sheets:

1. Open your Google Sheet
2. Go to **Extensions → Apps Script**
3. Paste the contents of `AnotherTechniqueScript/GoogleAppsScript.gs`
4. Run `setup()` — creates headers + installs trigger
5. Add URLs to Column C — they auto-process when edited

**Menu options:**
- **Process New URLs Now** — batch process all unprocessed rows
- **Set Search Criteria** — change search terms
- **Reprocess Selected Rows** — re-run selected rows

## Python CLI

For batch processing 1000+ URLs:

```bash
cd AnotherTechniqueScript
pip install requests pandas tqdm
python omni_scraper.py --input your_links.csv --output results.csv --col C
```

Options:
- `--col C` — column letter with URLs (default: C)
- `--delay 2.5` — seconds between requests (default: 2.5)
- `--quiet` — suppress progress bar

## Tech Stack

- **Frontend**: Vanilla HTML/CSS/JS (no framework, no build step)
- **Fetching**: [Jina Reader API](https://jina.ai/reader/) (`r.jina.ai`)
- **Export**: [SheetJS](https://sheetjs.com/) (XLSX)
- **Python CLI**: requests, pandas, tqdm
- **Google Apps Script**: Built-in `UrlFetchApp`

## File Structure

```
├── index.html                          (web app)
├── app.js                              (main logic)
├── style.css                           (responsive design)
├── AnotherTechniqueScript/
│   ├── omni_scraper.py                 (Python CLI)
│   ├── GoogleAppsScript.gs             (Google Sheets auto-processor)
│   └── README.md
└── _backup/                            (previous iterations)
```

## Deployment

### GitHub Pages
1. Push to GitHub
2. Go to **Settings → Pages**
3. Select **main branch**, `/ (root)`
4. Done!

### Netlify
Drag & drop the folder to [Netlify](https://netlify.com), or connect the GitHub repo.

## License

The [Console Personal Use License](LICENSE) applies to new original material. It allows free personal use and testing. Commercial use of material covered by it requires prior written permission.

The code previously released under MIT remains available under those terms. [Previous MIT notice](https://github.com/abdulrafaymoeen/linkdissector/tree/8caad40d398ea622c95c910266d81a1b25b1353a#license)

## Disclaimer

This tool is provided "as-is" for informational purposes only. We make no guarantees about accuracy and accept no liability for results. Use at your own discretion.
