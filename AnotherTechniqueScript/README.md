# Omni Calculator Link Scraper

Reads 1,500 URLs from your CSV → fetches each page via Jina Reader (bypasses
bot detection & handles PDFs automatically) → extracts the content title and
any omnicalculator.com URLs + calculator names cited.

---

## Setup (one time)

```bash
# 1. Make sure Python 3.8+ is installed
python --version

# 2. Install dependencies
pip install requests pandas tqdm
```

---

## Usage

```bash
python omni_scraper.py --input your_file.csv --output results.csv
```

### Options

| Flag | Default | Description |
|------|---------|-------------|
| `--input` | *(required)* | Your CSV file |
| `--output` | `results.csv` | Where to save results |
| `--col` | `C` | Column letter with URLs (A, B, C...) |
| `--delay` | `2.5` | Seconds between each request |

### Examples

```bash
# Basic usage (URLs in column C)
python omni_scraper.py --input links.csv --output results.csv

# If your URLs are in column B
python omni_scraper.py --input links.csv --output results.csv --col B

# Slower/safer (4 second delay)
python omni_scraper.py --input links.csv --output results.csv --delay 4
```

---

## Output columns

Your original CSV columns are preserved, plus these are added:

| Column | Description |
|--------|-------------|
| `extracted_title` | Title of the page or PDF |
| `omni_calculator_urls` | All omnicalculator.com URLs found (pipe-separated) |
| `omni_calculator_names` | Human-readable calculator names (pipe-separated) |
| `scrape_status` | `ok`, `error`, or `skipped` |
| `scrape_error` | Error message if something went wrong |

**Example output row:**
```
extracted_title       → "How to Calculate BMI: Complete Guide"
omni_calculator_urls  → https://www.omnicalculator.com/health/bmi | https://www.omnicalculator.com/health/calories
omni_calculator_names → Bmi (Health) | Calories (Health)
scrape_status         → ok
```

---

## Safety features

- **Auto-checkpoint every 25 rows** → if it crashes, re-run and it resumes where it left off
- **3 retries per URL** with increasing delays
- **Error log** saved separately → re-run just the failed URLs

## Retrying failures

```bash
# After the first run, retry only the URLs that failed:
python omni_scraper.py --input results_errors.csv --output retried.csv --col url
```

---

## Runtime estimate

At 2.5s per URL: ~1,500 URLs ≈ **~1 hour** to complete.
Run it, go make tea, come back to a finished CSV.
