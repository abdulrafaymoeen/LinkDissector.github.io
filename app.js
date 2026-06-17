// ===== Link Dissector — Jina Reader Edition =====
// Fetches URLs via r.jina.ai (public API, CORS-friendly)
// Real-time results: each URL result appears as it completes

const JINA_BASE = 'https://r.jina.ai/';
const $ = id => document.getElementById(id);

let results = [];
let isRunning = false;
let isPaused = false;
let stopRequested = false;
let csvData = null;

// ===== Tab Switching =====
document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(tab.dataset.tab).classList.add('active');
    });
});

// ===== CSV Upload =====
$('csv-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const lines = text.split('\n').map(l => l.trim()).filter(l => l);
    if (lines.length === 0) return;

    // Parse CSV manually (simple)
    const hasHeader = $('has-header').checked;
    const headers = hasHeader ? parseCSVLine(lines[0]) : lines[0].split(',').map((_, i) => `Column ${i + 1}`);
    const dataLines = hasHeader ? lines.slice(1) : lines;

    // Show column selector
    const wrap = $('col-select-wrap');
    wrap.classList.remove('hidden');
    const select = $('col-select');
    select.innerHTML = '';
    headers.forEach((h, i) => {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `${String.fromCharCode(65 + i)}: ${h || '(empty)'}`;
        select.appendChild(opt);
    });

    // Auto-detect URL column
    const urlColIdx = headers.findIndex(h => /url|link|href/i.test(h));
    if (urlColIdx >= 0) select.value = urlColIdx;

    csvData = { headers, rows: dataLines.map(l => parseCSVLine(l)) };
});

function parseCSVLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { inQuotes = !inQuotes; }
        else if (ch === ',' && !inQuotes) { result.push(current.trim()); current = ''; }
        else { current += ch; }
    }
    result.push(current.trim());
    return result;
}

// ===== Process Button =====
$('process-btn').addEventListener('click', async () => {
    let urls = [];

    // Get URLs from paste or CSV
    const activeTab = document.querySelector('.tab.active').dataset.tab;
    if (activeTab === 'paste') {
        const text = $('urls').value.trim();
        urls = (text.match(/https?:\/\/[^\s"'<>\],;)]+/gi) || []).map(u => u.replace(/[.,;:)\]>]+$/, ''));
    } else if (csvData) {
        const colIdx = parseInt($('col-select').value);
        urls = csvData.rows.map(r => (r[colIdx] || '').trim()).filter(u => u && u.startsWith('http'));
    }

    if (urls.length === 0) { alert('No valid URLs found.'); return; }

    const searchTerms = $('search-term').value.split(',').map(t => t.trim()).filter(t => t);
    if (searchTerms.length === 0) { alert('Enter at least one search term.'); return; }

    await processURLs(urls, searchTerms);
});

// ===== Processing Engine =====
async function processURLs(urls, searchTerms) {
    isRunning = true;
    isPaused = false;
    stopRequested = false;

    $('progress-section').classList.remove('hidden');
    $('pause-btn').classList.remove('hidden');
    $('stop-btn').classList.remove('hidden');
    $('process-btn').disabled = true;

    let found = 0, errors = 0, notfound = 0;

    for (let i = 0; i < urls.length; i++) {
        if (stopRequested) break;
        while (isPaused) { await sleep(200); if (stopRequested) break; }
        if (stopRequested) break;

        const url = urls[i];

        // Update progress
        const pct = Math.round(((i + 1) / urls.length) * 100);
        $('progress-fill').style.width = pct + '%';
        $('progress-text').textContent = `${i + 1} / ${urls.length} (${pct}%) — ${url.substring(0, 60)}…`;

        // Show "loading" row
        const loadingId = `loading-${i}`;
        appendLoadingRow(loadingId, i + 1, url);

        try {
            const result = await fetchViaJina(url, searchTerms);
            results.push(result);

            // Update stats
            if (result.omniUrls.length > 0) found++;
            else if (result.error) errors++;
            else notfound++;

            // Replace loading row with real result
            replaceRow(loadingId, result);
        } catch (err) {
            const result = { url, title: '', omniUrls: [], calcNames: [], textRef: '', error: err.message, rawText: '' };
            results.push(result);
            errors++;
            replaceRow(loadingId, result);
        }

        updateStats(i + 1, found, errors, notfound);

        // Delay between requests
        if (i < urls.length - 1) await sleep(2000);
    }

    isRunning = false;
    $('pause-btn').classList.add('hidden');
    $('resume-btn').classList.add('hidden');
    $('stop-btn').classList.add('hidden');
    $('process-btn').disabled = false;
    $('progress-text').textContent = stopRequested ? `Stopped at ${results.length}` : `✅ Complete! ${results.length} processed`;
}

// ===== Fetch via Jina Reader =====
async function fetchViaJina(url, searchTerms) {
    const jinaUrl = JINA_BASE + url;
    const resp = await fetch(jinaUrl, {
        headers: { 'Accept': 'text/plain', 'X-No-Cache': 'true', 'X-Timeout': '30' },
    });

    if (!resp.ok) {
        if (resp.status === 403 || resp.status === 401) {
            return { url, title: '', omniUrls: [], calcNames: [], textRef: '', error: null, paywall: true, paywallReason: `HTTP ${resp.status} — Access Restricted`, rawText: '' };
        }
        throw new Error(`HTTP ${resp.status}`);
    }
    const text = await resp.text();

    // Detect paywall in content
    const lower = text.toLowerCase();
    if (text.length < 1000 && (lower.includes('sign in') || lower.includes('subscribe') || lower.includes('paywall') || lower.includes('access denied'))) {
        const title = extractTitle(text);
        return { url, title, omniUrls: [], calcNames: [], textRef: '', error: null, paywall: true, paywallReason: 'Content indicates paywall/restriction', rawText: text.substring(0, 2000) };
    }

    // Fix broken URLs
    const fixedText = fixBrokenURLs(text);

    // Find Omni URLs
    const omniUrls = [];
    const calcNames = [];
    const seenPaths = new Set();

    // Pattern 1: Full URLs
    const urlPattern = /https?:\/\/(?:www\.)?omnicalculator\.com(?:\/[^\s)\]"',;]*)?/gi;
    let m;
    while ((m = urlPattern.exec(fixedText)) !== null) {
        let u = m[0].replace(/[.,;:)\]"'\n\r\s]+$/, '');
        if (u.length > 14) {
            const clean = u.replace(/[?#].*$/, '').replace(/\/$/, '');
            const pathMatch = clean.match(/omnicalculator\.com(\/.+)/i);
            const path = pathMatch ? pathMatch[1] : '/';
            if (!seenPaths.has(path)) {
                seenPaths.add(path);
                omniUrls.push(clean);
                if (pathMatch) calcNames.push(extractCalcName(path));
            }
        }
    }

    // Pattern 2: Bare domain
    const barePattern = /(?<!["'\/\w])(?:www\.)?omnicalculator\.com(?:\/[a-zA-Z0-9_\-\/]+)?/gi;
    while ((m = barePattern.exec(fixedText)) !== null) {
        let u = m[0].replace(/[.,;:)\]"'\n\r\s]+$/, '');
        if (!u.startsWith('http')) u = 'https://www.' + u;
        const clean = u.replace(/[?#].*$/, '').replace(/\/$/, '');
        const pathMatch = clean.match(/omnicalculator\.com(\/.+)/i);
        const path = pathMatch ? pathMatch[1] : '/';
        if (!seenPaths.has(path)) {
            seenPaths.add(path);
            omniUrls.push(clean);
            if (pathMatch) calcNames.push(extractCalcName(path));
        }
    }

    // Text reference — capture full sentence containing search term
    // Use [^\n] to allow periods in URLs (like omnicalculator.com), then trim to sentence
    let textRef = '';
    for (const term of (searchTerms || [])) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // Wide capture: everything on surrounding lines
        const widePattern = new RegExp(`[^\\n]{0,300}${escaped}[^\\n]{0,500}`, 'i');
        const wideMatch = fixedText.match(widePattern);
        if (wideMatch) {
            let raw = wideMatch[0].trim();
            const termIdx = raw.toLowerCase().indexOf(term.toLowerCase());
            if (termIdx > 0) {
                // Go back TWO sentence periods (current + previous sentence)
                let periodCount = 0;
                let start = 0;
                for (let j = termIdx; j >= 0; j--) {
                    if (raw[j] === '.' && (j + 1 >= raw.length || raw[j + 1] === ' ' || raw[j + 1] === '\n')) {
                        periodCount++;
                        if (periodCount >= 2) { start = j + 2; break; }
                    }
                }
                // Find sentence end (next ". " or end)
                let end = raw.length;
                for (let j = termIdx + term.length; j < raw.length; j++) {
                    if (raw[j] === '.' && (j + 1 >= raw.length || raw[j + 1] === ' ' || raw[j + 1] === '\n')) {
                        end = j + 1; break;
                    }
                }
                raw = raw.substring(start, end).trim();
            }
            // Clean markdown links: [url](url) -> url
            raw = raw.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
            raw = raw.replace(/\[|\]/g, '');
            textRef = raw.substring(0, 500);
            break;
        }
    }

    // PRIORITY: If no Omni reference found, skip title — mark as Not Found
    if (omniUrls.length === 0 && !textRef) {
        return { url, title: '', omniUrls: [], calcNames: [], textRef: '', error: null, paywall: false, paywallReason: '', rawText: text.substring(0, 2000) };
    }

    // Only extract title if we found an Omni reference
    const title = extractTitle(text);

    // If no calc names from URL paths, use the text reference sentence
    const calcDisplay = calcNames.length > 0 ? calcNames : (textRef ? [textRef] : []);
    return { url, title, omniUrls, calcNames: calcDisplay, textRef, error: null, paywall: false, paywallReason: '', rawText: text.substring(0, 5000) };
}

function extractTitle(text) {
    const lines = text.split('\n');

    // Strategy 1: "Title:" metadata
    for (const line of lines) {
        const s = line.trim();
        if (s.toLowerCase().startsWith('title:')) {
            const t = s.substring(6).trim();
            if (!t.endsWith('.pdf') && t.length > 5) return t;
        }
    }

    // Strategy 2: Join H1 headings
    const h1Lines = [];
    let foundH1 = false;
    for (const line of lines) {
        const s = line.trim();
        if (s.startsWith('# ')) { h1Lines.push(s.substring(2).trim()); foundH1 = true; }
        else if (foundH1 && s) break;
    }
    if (h1Lines.length > 0) {
        const joined = h1Lines.join(' ').trim();
        if (joined.length > 10) return joined;
    }

    // Strategy 3: First meaningful line
    for (const line of lines) {
        const s = line.trim();
        if (!s || s.startsWith('http') || s.startsWith('---') || s.startsWith('<!--')) continue;
        if (s.startsWith('URL Source') || s.startsWith('Published') || s.startsWith('Number of') || s.startsWith('Markdown')) continue;
        if (s.length > 10) return s.substring(0, 200);
    }

    return '';
}

function fixBrokenURLs(text) {
    // Join URLs broken across lines
    text = text.replace(/(https?:\/\/[^\s]+?)\s*\n\s*([a-z0-9_\-]+(?:\s*[\-_]\s*[a-z0-9_\-]+)*)/g,
        (m, url, rest) => url + rest.replace(/[\s]/g, ''));
    text = text.replace(/(https?:\/\/[^\s]+?\/[a-z0-9_\-]+)\s*\n\s*(\/[a-z0-9_\-\/]+)/g,
        (m, url, rest) => url + rest.replace(/[\s]/g, ''));
    return text;
}

function extractCalcName(path) {
    const parts = path.replace(/^\/|\/$/g, '').split('/').filter(p => p);
    if (parts.length >= 2) {
        const name = parts[parts.length - 1].replace(/[\-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        const cat = parts[parts.length - 2].replace(/[\-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        return `${name} (${cat})`;
    }
    return parts.length ? parts[0].replace(/[\-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : '';
}

// ===== UI Updates =====
function appendLoadingRow(id, num, url) {
    const tbody = $('results-body');
    const tr = document.createElement('tr');
    tr.id = id;
    tr.innerHTML = `<td>${num}</td><td><a href="${esc(url)}" target="_blank">${esc(trunc(url, 60))}</a></td><td colspan="6" class="status-pending">⏳ Fetching…</td><td></td>`;
    tbody.appendChild(tr);
    $('empty').style.display = 'none';
}

function replaceRow(id, r) {
    const tr = document.getElementById(id);
    if (!tr) return;
    const num = tr.children[0].textContent;
    const found = r.omniUrls.length > 0;

    tr.innerHTML = `
        <td>${num}</td>
        <td><a href="${esc(r.url)}" target="_blank">${esc(trunc(r.url, 60))}</a></td>
        <td>${esc(trunc(r.title || '-', 100))}</td>
        <td>${r.omniUrls.map(u => `<a href="${esc(u)}" target="_blank" class="omni-url">${esc(trunc(u, 60))}</a>`).join('<br>')}</td>
        <td>${r.calcNames.join(', ')}</td>
        <td>${r.paywall ? `<span class="status-error">🔒 ${esc(r.paywallReason)}</span>` : '-'}</td>
        <td>${r.error ? `<span class="status-error">❌ ${esc(r.error)}</span>` : '-'}</td>
        <td>
            ${r.rawText ? `<button class="btn-remove" onclick="window.__preview('${esc(r.url)}', this)" title="Preview">👁</button>` : ''}
            <button class="btn-remove" onclick="window.__remove(this)" title="Remove">✕</button>
        </td>`;

    // Highlight row briefly
    tr.style.background = found ? 'rgba(0,184,148,0.1)' : 'rgba(255,64,89,0.05)';
    setTimeout(() => { tr.style.background = ''; }, 2000);
}

function updateStats(total, found, errors, notfound) {
    $('stat-total').textContent = total;
    $('stat-found').textContent = found;
    $('stat-error').textContent = errors;
    $('stat-notfound').textContent = notfound;
    $('count').textContent = results.length;
}

// ===== Preview =====
window.__preview = (url, btn) => {
    const r = results.find(r => r.url === url);
    if (!r) return;
    $('preview-section').classList.remove('hidden');
    $('preview-url').textContent = r.url;
    $('preview-content').textContent = r.rawText || 'No preview available';
    $('preview-section').scrollIntoView({ behavior: 'smooth' });
};

$('close-preview').addEventListener('click', () => $('preview-section').classList.add('hidden'));

// ===== Remove =====
window.__remove = (btn) => {
    const tr = btn.closest('tr');
    const url = tr.querySelector('a')?.href;
    results = results.filter(r => r.url !== url);
    tr.remove();
    $('count').textContent = results.length;
};

// ===== Export =====
$('export-csv').addEventListener('click', () => {
    if (results.length === 0) return;
    const csv = ['Original URL,Title,Omni URL(s),Calculator Name(s),Paywall,Error'];
    results.forEach(r => {
        csv.push(`"${r.url}","${(r.title || '').replace(/"/g, '""')}","${r.omniUrls.join(' | ')}","${r.calcNames.join(' | ')}","${r.paywall ? r.paywallReason : ''}","${(r.error || '').replace(/"/g, '""')}"`);
    });
    download('link-dissector-results.csv', csv.join('\n'), 'text/csv');
});

$('export-xlsx').addEventListener('click', () => {
    if (results.length === 0 || typeof XLSX === 'undefined') return;
    const data = results.map(r => ({
        'Original URL': r.url,
        'Title': r.title || '',
        'Omni URL(s)': r.omniUrls.join(' | '),
        'Calculator Name(s)': r.calcNames.join(' | '),
        'Paywall': r.paywall ? r.paywallReason : '',
        'Error': r.error || '',
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Results');
    XLSX.writeFile(wb, 'link-dissector-results.xlsx');
});

$('clear-btn').addEventListener('click', () => {
    if (results.length === 0) return;
    if (!confirm(`Clear all ${results.length} results?`)) return;
    results = [];
    $('results-body').innerHTML = '';
    $('count').textContent = '0';
    $('empty').style.display = 'block';
    updateStats(0, 0, 0, 0);
});

// ===== Controls =====
$('pause-btn').addEventListener('click', () => { isPaused = true; $('pause-btn').classList.add('hidden'); $('resume-btn').classList.remove('hidden'); });
$('resume-btn').addEventListener('click', () => { isPaused = false; $('resume-btn').classList.add('hidden'); $('pause-btn').classList.remove('hidden'); });
$('stop-btn').addEventListener('click', () => { stopRequested = true; isPaused = false; });

// ===== Filter =====
$('filter').addEventListener('input', (e) => {
    const term = e.target.value.toLowerCase();
    document.querySelectorAll('#results-body tr').forEach(tr => {
        tr.style.display = tr.textContent.toLowerCase().includes(term) ? '' : 'none';
    });
});

// ===== Helpers =====
function esc(s) { return (s || '').replace(/&/g, '&').replace(/</g, '<').replace(/>/g, '>').replace(/"/g, '"'); }
function trunc(s, n) { return (s || '').length > n ? s.substring(0, n) + '…' : s; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    a.click();
}