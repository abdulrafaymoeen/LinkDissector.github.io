"""
Omni Calculator Link Scraper
============================
Reads URLs from Column C of a CSV, fetches each page via Jina Reader,
extracts the page title and any omnicalculator.com URLs + calculator names.

Usage:
    python omni_scraper.py --input links.csv --output results.csv

Requirements:
    pip install requests pandas tqdm
"""

import argparse
import re
import sys
import time
import requests
import pandas as pd
from tqdm import tqdm
from datetime import datetime

# ── Config ────────────────────────────────────────────────────────────────────

JINA_BASE = "https://r.jina.ai/"
OMNI_DOMAIN = "omnicalculator.com"

# Delay between requests (seconds). Increase if you hit rate limits.
REQUEST_DELAY = 2.5

# Retry config
MAX_RETRIES = 3
RETRY_DELAY = 10  # seconds between retries

# Jina reader headers
HEADERS = {
    "Accept": "text/plain",          # Get plain text / markdown back
    "X-No-Cache": "true",            # Always fetch fresh
    "X-Timeout": "30",               # 30s page timeout
}

# ── Regex patterns ─────────────────────────────────────────────────────────────

# Matches any omnicalculator.com URL (with or without https://)
# Handles URLs that may span lines (Jina Reader sometimes wraps long URLs)
OMNI_URL_PATTERN = re.compile(
    r'https?://(?:www\.)?omnicalculator\.com(?:/[^\s\)\]\"\'>,;]*)?',
    re.IGNORECASE
)

# Also catch bare domain references like omnicalculator.com/finance/bmi
# Also catches http://omnicalculator.com (without path)
OMNI_BARE_PATTERN = re.compile(
    r'(?<!["\'/\w])(?:www\.)?omnicalculator\.com(?:/[a-zA-Z0-9_\-/]+)?',
    re.IGNORECASE
)

# Extract calculator name from URL path (last segment)
def extract_calc_name(path: str) -> str:
    """Turn /finance/bmi into 'bmi' or /health/calories into 'calories'."""
    parts = [p for p in path.strip("/").split("/") if p]
    if len(parts) >= 2:
        category = parts[-2]
        name = parts[-1]
        # Clean up slugs: replace hyphens with spaces, title case
        name_clean = name.replace("-", " ").replace("_", " ").title()
        cat_clean = category.replace("-", " ").replace("_", " ").title()
        return f"{name_clean} ({cat_clean})"
    elif parts:
        return parts[-1].replace("-", " ").replace("_", " ").title()
    return ""


# ── Core fetch ────────────────────────────────────────────────────────────────

def fetch_via_jina(url: str) -> dict:
    """
    Fetch a URL through Jina Reader.
    Returns dict with: title, omni_urls, omni_calculators, raw_text, error
    """
    result = {
        "title": "",
        "omni_urls": "",
        "omni_calculators": "",
        "status": "ok",
        "error": "",
    }

    jina_url = JINA_BASE + url.strip()

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = requests.get(jina_url, headers=HEADERS, timeout=40)
            resp.raise_for_status()
            text = resp.text
            break
        except requests.exceptions.Timeout:
            result["error"] = "Timeout"
            result["status"] = "error"
            if attempt < MAX_RETRIES:
                time.sleep(RETRY_DELAY)
            else:
                return result
        except requests.exceptions.HTTPError as e:
            result["error"] = f"HTTP {resp.status_code}"
            result["status"] = "error"
            if attempt < MAX_RETRIES and resp.status_code in (429, 503):
                time.sleep(RETRY_DELAY * attempt)
            else:
                return result
        except Exception as e:
            result["error"] = str(e)
            result["status"] = "error"
            if attempt < MAX_RETRIES:
                time.sleep(RETRY_DELAY)
            else:
                return result

    # ── Extract title ──────────────────────────────────────────────────────
    # Jina returns markdown. Title extraction with multiple strategies.
    title = ""

    # Strategy 1: Jina metadata "Title:" line (skip filenames like "199323.pdf")
    for line in text.splitlines():
        line_stripped = line.strip()
        if line_stripped.lower().startswith("title:"):
            t = line_stripped[6:].strip()
            if not t.endswith('.pdf') and len(t) > 5:
                title = t
                break

    # Strategy 2: Join consecutive H1 headings (multi-line PDF titles)
    if not title:
        h1_lines = []
        found_h1 = False
        for line in text.splitlines():
            line_stripped = line.strip()
            if line_stripped.startswith('# '):
                h1_lines.append(line_stripped[2:].strip())
                found_h1 = True
            elif found_h1 and line_stripped:
                break  # Stop at first non-empty non-H1
            # Skip blank lines between H1s
        if h1_lines:
            joined = ' '.join(h1_lines).strip()
            if len(joined) > 10:
                title = joined

    # Strategy 3: First meaningful non-metadata line
    if not title or title.endswith('.pdf'):
        for line in text.splitlines():
            line_stripped = line.strip()
            if not line_stripped:
                continue
            if line_stripped.startswith(('http', '---', '<!--', 'URL Source', 'Published Time', 'Number of', 'Markdown Content')):
                continue
            if len(line_stripped) > 10:
                title = line_stripped[:200]
                break

    result["title"] = title

    # ── Fix broken URLs before searching ───────────────────────────────────
    # Jina Reader sometimes breaks URLs across lines in PDF text
    # e.g. "https://.../abs\n\nolute -humidity" or "https://.../es\n\n/finanzas/..."
    text = re.sub(
        r'(https?://[^\s]+?)\s*\n\s*([a-z0-9_\-]+(?:\s*[\-_]\s*[a-z0-9_\-]+)*)',
        lambda m: m.group(1) + m.group(2).replace(' ', '').replace('\n', ''),
        text
    )
    text = re.sub(
        r'(https?://[^\s]+?/[a-z0-9_\-]+)\s*\n\s*(/[a-z0-9_\-/]+)',
        lambda m: m.group(1) + m.group(2).replace('\n', '').replace(' ', ''),
        text
    )

    # ── Extract Omni Calculator URLs ───────────────────────────────────────
    found_urls = set()

    for match in OMNI_URL_PATTERN.finditer(text):
        full_url = match.group(0).rstrip(".,;:)\"'\n\r")
        # Remove trailing whitespace and line continuation artifacts
        full_url = re.sub(r'\s+$', '', full_url)
        # Remove trailing hyphens from line-wrapped URLs
        full_url = re.sub(r'-$', '', full_url)
        # Normalize
        if not full_url.startswith("http"):
            full_url = "https://" + full_url
        if len(full_url) > 14:  # Only add if it has a meaningful domain
            found_urls.add(full_url)

    for match in OMNI_BARE_PATTERN.finditer(text):
        full_match = match.group(0).rstrip(".,;:)\"'\n\r")
        full_match = re.sub(r'\s+$', '', full_match)
        # Build full URL
        if not full_match.startswith("http"):
            full_url = f"https://www.{full_match}"
        else:
            full_url = full_match
        found_urls.add(full_url)

    # Build calculator names from URLs
    calc_names = []
    clean_urls = []
    seen_paths = set()
    for u in sorted(found_urls):
        try:
            # Strip query strings and fragments for clean URL
            clean_u = re.sub(r'[?#].*$', '', u).rstrip('/')
            path = re.search(r'omnicalculator\.com(/.+)', clean_u, re.I).group(1)
            # Deduplicate by path (ignore UTM variants)
            if path in seen_paths:
                continue
            seen_paths.add(path)
            name = extract_calc_name(path)
            if name:
                calc_names.append(name)
            clean_urls.append(clean_u)
        except Exception:
            clean_urls.append(u)

    # If no calc names extracted from URL paths, use text reference as fallback
    if not calc_names:
        text_ref_match = re.search(r'.{0,100}omnicalculator.{0,200}', text, re.I)
        if text_ref_match:
            calc_names = [text_ref_match.group(0).strip()[:200]]

    result["omni_urls"] = " | ".join(clean_urls)
    result["omni_calculators"] = " | ".join(calc_names)

    return result


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Scrape links and find Omni Calculator references.")
    parser.add_argument("--input",  required=True, help="Input CSV file path")
    parser.add_argument("--output", default="results.csv", help="Output CSV file path")
    parser.add_argument("--col",    default="C", help="Column with URLs (letter like C, or 0-indexed number)")
    parser.add_argument("--delay",  type=float, default=REQUEST_DELAY, help="Delay between requests in seconds")
    parser.add_argument("--quiet",  action="store_true", help="Suppress progress bar (useful in non-interactive terminals)")
    args = parser.parse_args()

    # ── Load CSV ───────────────────────────────────────────────────────────
    print(f"\n📂 Loading: {args.input}")
    df = pd.read_csv(args.input, header=0)

    # Resolve column
    col = args.col
    if len(col) == 1 and col.isalpha():
        col_idx = ord(col.upper()) - ord('A')
        col_name = df.columns[col_idx]
    elif col.isdigit():
        col_idx = int(col)
        col_name = df.columns[col_idx]
    else:
        col_name = col  # assume it's a header name

    print(f"📋 Using column: '{col_name}' (index {df.columns.get_loc(col_name)})")
    print(f"🔗 Total URLs: {len(df)}\n")

    # ── Output columns ─────────────────────────────────────────────────────
    df["extracted_title"]       = ""
    df["omni_calculator_urls"]  = ""
    df["omni_calculator_names"] = ""
    df["scrape_status"]         = ""
    df["scrape_error"]          = ""

    # ── Resume support: track a checkpoint file ────────────────────────────
    checkpoint_file = args.output.replace(".csv", "_checkpoint.csv")

    errors = []
    start_idx = 0

    # Check for existing partial output to resume
    try:
        existing = pd.read_csv(checkpoint_file)
        done = existing["scrape_status"].notna() & (existing["scrape_status"] != "")
        start_idx = done.sum()
        df.update(existing)
        print(f"⏩ Resuming from row {start_idx} (checkpoint found)\n")
    except FileNotFoundError:
        pass

    # ── Process ────────────────────────────────────────────────────────────
    print(f"🚀 Starting scrape (delay: {args.delay}s between requests)\n")

    iterator = tqdm(df.iterrows(), total=len(df), desc="Scraping", unit="url", disable=args.quiet, file=sys.stdout)
    for i, row in iterator:
        if i < start_idx:
            continue  # already done

        url = str(row[col_name]).strip()

        if not url or url.lower() in ("nan", "none", ""):
            df.at[i, "scrape_status"] = "skipped"
            df.at[i, "scrape_error"] = "Empty URL"
            continue

        result = fetch_via_jina(url)

        df.at[i, "extracted_title"]       = result["title"]
        df.at[i, "omni_calculator_urls"]  = result["omni_urls"]
        df.at[i, "omni_calculator_names"] = result["omni_calculators"]
        df.at[i, "scrape_status"]         = result["status"]
        df.at[i, "scrape_error"]          = result["error"]

        if result["status"] == "error":
            errors.append({"row": i + 1, "url": url, "error": result["error"]})

        # Save checkpoint every 25 rows
        if i % 25 == 0:
            df.to_csv(checkpoint_file, index=False)

        time.sleep(args.delay)

    # ── Save final output ──────────────────────────────────────────────────
    df.to_csv(args.output, index=False)
    print(f"\n✅ Done! Results saved to: {args.output}")

    # ── Summary ────────────────────────────────────────────────────────────
    total       = len(df)
    ok          = (df["scrape_status"] == "ok").sum()
    skipped     = (df["scrape_status"] == "skipped").sum()
    errored     = (df["scrape_status"] == "error").sum()
    with_omni   = (df["omni_calculator_urls"] != "").sum()

    print(f"""
📊 Summary
──────────────────────────────
  Total URLs:          {total}
  ✅ Successfully scraped: {ok}
  ⚠️  Skipped (empty):     {skipped}
  ❌ Errors:               {errored}
  🔗 Found Omni URLs:      {with_omni}
──────────────────────────────
""")

    if errors:
        error_file = args.output.replace(".csv", "_errors.csv")
        pd.DataFrame(errors).to_csv(error_file, index=False)
        print(f"⚠️  Error log saved to: {error_file}")
        print("   Tip: Re-run with --input {error_file} to retry failed URLs\n")


if __name__ == "__main__":
    main()
