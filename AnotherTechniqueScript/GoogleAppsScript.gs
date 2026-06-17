/**
 * Link Dissector - Google Apps Script
 * Auto-processes URLs in your Google Sheet.
 * Install: Extensions -> Apps Script -> paste this code -> run setup()
 *
 * HOW IT WORKS:
 * 1. Uses the ACTIVE sheet (the one you're viewing when you run setup)
 * 2. When you add a URL to Column C, it auto-processes that row ONCE
 * 3. To re-run: clear the Status cell, then edit the URL cell again
 * 4. Or use menu: Link Dissector > Reprocess Selected Rows
 */

const URL_COL = 3;        // Column C
const TITLE_COL = 4;      // Column D
const OMNI_URL_COL = 5;   // Column E
const CALC_NAME_COL = 6;  // Column F
const STATUS_COL = 7;     // Column G
const ERROR_COL = 8;      // Column H
const PAYWALL_COL = 9;    // Column I
const START_ROW = 2;
const JINA_BASE = 'https://r.jina.ai/';
var SEARCH_TERMS = 'omnicalculator.com, Omni Calculator';  // Default search — change via menu

// ── Setup: Create headers + install onEdit trigger ───────────────
function setup() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  
  sheet.getRange(1, URL_COL).setValue('URL');
  sheet.getRange(1, TITLE_COL).setValue('Title');
  sheet.getRange(1, OMNI_URL_COL).setValue('Omni Calculator URL(s)');
  sheet.getRange(1, CALC_NAME_COL).setValue('Calculator Name(s)');
  sheet.getRange(1, STATUS_COL).setValue('Status');
  sheet.getRange(1, ERROR_COL).setValue('Error');
  sheet.getRange(1, PAYWALL_COL).setValue('Paywall');
  for (var col = TITLE_COL; col <= PAYWALL_COL; col++) sheet.autoResizeColumn(col);
  
  // Install onEdit trigger (fires when user edits any cell)
  var triggers = ScriptApp.getProjectTriggers();
  var has = triggers.some(function(t) { return t.getHandlerFunction() === 'onEditProcess'; });
  if (!has) {
    ScriptApp.newTrigger('onEditProcess')
      .forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet())
      .onEdit()
      .create();
  }
  
  try {
    SpreadsheetApp.getUi().alert(
      'Setup complete!\n\n' +
      'Sheet: "' + sheet.getName() + '"\n\n' +
      'When you add a URL to Column C, it auto-processes ONCE.\n' +
      'To re-run a row: clear the Status cell, then edit the URL cell.\n\n' +
      'Menu: Link Dissector > Process New URLs / Reprocess Selected'
    );
  } catch (e) {
    Logger.log('Setup complete on sheet: ' + sheet.getName());
  }
}

// ── onEdit Trigger: Process edited/pasted rows (once each) ───────
function onEditProcess(e) {
  var range = e.range;
  var sheet = range.getSheet();
  var col = range.getColumn();
  var startRow = range.getRow();
  var numRows = range.getNumRows();
  
  // Only trigger if edit was in or near the URL column
  if (col !== URL_COL && col !== URL_COL - 1) return;
  if (startRow < START_ROW) return;
  
  // Handle single cell edit OR bulk paste
  var processed = 0;
  for (var i = 0; i < numRows; i++) {
    var row = startRow + i;
    if (row < START_ROW) continue;
    
    var url = String(sheet.getRange(row, URL_COL).getValue()).trim();
    if (!url || url === 'nan' || url === 'none') continue;
    
    // Check if already processed (status not empty) — prevents re-run
    var status = String(sheet.getRange(row, STATUS_COL).getValue()).trim();
    if (status) continue;
    
    // Process this row
    processSingleRow(sheet, row, url);
    processed++;
    
    // Delay between rows to avoid rate limits
    if (i < numRows - 1) Utilities.sleep(2500);
  }
  
  if (processed > 0) Logger.log('Auto-processed ' + processed + ' URL(s)');
}

// ── Process a single row ─────────────────────────────────────────
function processSingleRow(sheet, row, url) {
  sheet.getRange(row, STATUS_COL).setValue('Processing...');
  SpreadsheetApp.flush();
  
  try {
    var result = fetchViaJina(url);
    sheet.getRange(row, TITLE_COL).setValue(result.title);
    sheet.getRange(row, OMNI_URL_COL).setValue(result.omniUrls.join(' | '));
    // If no calc names extracted from URL paths, use the text reference sentence
    var calcDisplay = result.calcNames.length > 0 ? result.calcNames.join(' | ') : (result.textRef || '');
    sheet.getRange(row, CALC_NAME_COL).setValue(calcDisplay);
    sheet.getRange(row, STATUS_COL).setValue(result.paywall ? 'Paywall' : (result.error ? 'Error' : 'OK'));
    sheet.getRange(row, ERROR_COL).setValue(result.error || '');
    sheet.getRange(row, PAYWALL_COL).setValue(result.paywall ? result.paywallReason : '');
  } catch (err) {
    sheet.getRange(row, STATUS_COL).setValue('Error');
    sheet.getRange(row, ERROR_COL).setValue(err.message);
  }
}

// ── Menu: Process all new (unprocessed) URLs ─────────────────────
function processNewURLs() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var lastRow = sheet.getLastRow();
  if (lastRow < START_ROW) return;
  var urls = sheet.getRange(START_ROW, URL_COL, lastRow - START_ROW + 1, 1).getValues();
  var statuses = sheet.getRange(START_ROW, STATUS_COL, lastRow - START_ROW + 1, 1).getValues();
  var processed = 0;
  for (var i = 0; i < urls.length; i++) {
    var url = String(urls[i][0]).trim();
    var status = String(statuses[i][0]).trim();
    if (!url || url === 'nan' || url === 'none') continue;
    if (status) continue;
    processSingleRow(sheet, START_ROW + i, url);
    processed++;
    if (i < urls.length - 1) Utilities.sleep(2500);
  }
  if (processed > 0) Logger.log('Processed ' + processed + ' new URL(s)');
}

// ── Menu: Reprocess selected rows ────────────────────────────────
function processSelectedRows() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var sel = sheet.getActiveRange();
  for (var i = 0; i < sel.getNumRows(); i++) {
    var row = sel.getRow() + i;
    // Clear all output columns to force reprocess
    sheet.getRange(row, STATUS_COL).setValue('');
    sheet.getRange(row, TITLE_COL).setValue('');
    sheet.getRange(row, OMNI_URL_COL).setValue('');
    sheet.getRange(row, CALC_NAME_COL).setValue('');
    sheet.getRange(row, ERROR_COL).setValue('');
    sheet.getRange(row, PAYWALL_COL).setValue('');
  }
  processNewURLs();
}

// ── Fetch via Jina Reader (with gradual backoff) ─────────────────
function fetchViaJina(url) {
  var result = { title: '', omniUrls: [], calcNames: [], paywall: false, paywallReason: '', error: null };
  var jinaUrl = JINA_BASE + url.trim();
  var text = '';
  
  // Gradual backoff: 10s, 1min, 5min
  var backoffDelays = [10000, 60000, 300000];
  
  for (var attempt = 0; attempt < backoffDelays.length; attempt++) {
    try {
      var resp = UrlFetchApp.fetch(jinaUrl, { headers: { 'Accept': 'text/plain', 'X-Timeout': '30' }, muteHttpExceptions: true });
      
      if (resp.getResponseCode() === 403 || resp.getResponseCode() === 401) {
        result.paywall = true;
        result.paywallReason = 'HTTP ' + resp.getResponseCode();
        return result;
      }
      
      if (resp.getResponseCode() !== 200) {
        if (attempt < backoffDelays.length - 1) { Utilities.sleep(backoffDelays[attempt]); continue; }
        result.error = 'HTTP ' + resp.getResponseCode();
        return result;
      }
      
      text = resp.getContentText();
      break;
      
    } catch (err) {
      if (attempt < backoffDelays.length - 1) { Utilities.sleep(backoffDelays[attempt]); continue; }
      result.error = err.message;
      return result;
    }
  }
  
  // Detect paywall in content
  var lower = text.toLowerCase();
  if (text.length < 1000 && (lower.indexOf('sign in') >= 0 || lower.indexOf('subscribe') >= 0 || lower.indexOf('paywall') >= 0 || lower.indexOf('access denied') >= 0)) {
    result.paywall = true;
    result.paywallReason = 'Content indicates paywall';
    result.title = extractTitle(text);
    return result;
  }
  
  text = fixBrokenURLs(text);
  
  // Find text reference (full sentence containing search term)
  var terms = SEARCH_TERMS.split(',').map(function(t) { return t.trim().toLowerCase(); }).filter(function(t) { return t; });
  var textRef = '';
  for (var ti = 0; ti < terms.length; ti++) {
    var escaped = terms[ti].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Wide capture on same line (allow periods in URLs like omnicalculator.com)
    var widePattern = new RegExp('[^\\n]{0,300}' + escaped + '[^\\n]{0,500}', 'i');
    var wideMatch = text.match(widePattern);
    if (wideMatch) {
      var raw = wideMatch[0].trim();
      var termIdx = raw.toLowerCase().indexOf(terms[ti].toLowerCase());
      if (termIdx > 0) {
        // Find sentence start: go back TWO periods (current sentence + previous sentence)
        var periodCount = 0;
        var start = 0;
        for (var j = termIdx; j >= 0; j--) {
          if (raw[j] === '.' && (j + 1 >= raw.length || raw[j + 1] === ' ' || raw[j + 1] === '\n')) {
            periodCount++;
            if (periodCount >= 2) { start = j + 2; break; }
          }
        }
        // Find sentence end (next ". " or end)
        var end = raw.length;
        for (var k = termIdx + terms[ti].length; k < raw.length; k++) {
          if (raw[k] === '.' && (k + 1 >= raw.length || raw[k + 1] === ' ' || raw[k + 1] === '\n')) { end = k + 1; break; }
        }
        raw = raw.substring(start, end).trim();
      }
      // Clean markdown links: [url](url) -> url
      raw = raw.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
      // Clean remaining markdown brackets
      raw = raw.replace(/\[|\]/g, '');
      textRef = raw.substring(0, 500);
      break;
    }
  }

  // Find Omni URLs
  var seen = {};
  var urlPattern = /https?:\/\/(?:www\.)?omnicalculator\.com(?:\/[^\s)\]"',;]*)?/gi;
  var m;
  while ((m = urlPattern.exec(text)) !== null) {
    var u = m[0].replace(/[.,;:)\]"'\n\r\s]+$/, '');
    if (u.length > 14) {
      var clean = u.replace(/[?#].*$/, '').replace(/\/$/, '');
      var pm = clean.match(/omnicalculator\.com(\/.+)/i);
      var p = pm ? pm[1] : '/';
      if (!seen[p]) { seen[p] = true; result.omniUrls.push(clean); if (pm) result.calcNames.push(extractCalcName(p)); }
    }
  }
  
  var barePattern = /(?<!["'\/\w])(?:www\.)?omnicalculator\.com(?:\/[a-zA-Z0-9_\-\/]+)?/gi;
  while ((m = barePattern.exec(text)) !== null) {
    var u2 = m[0].replace(/[.,;:)\]"'\n\r\s]+$/, '');
    if (!u2.startsWith('http')) u2 = 'https://www.' + u2;
    var clean2 = u2.replace(/[?#].*$/, '').replace(/\/$/, '');
    var pm2 = clean2.match(/omnicalculator\.com(\/.+)/i);
    var p2 = pm2 ? pm2[1] : '/';
    if (!seen[p2]) { seen[p2] = true; result.omniUrls.push(clean2); if (pm2) result.calcNames.push(extractCalcName(p2)); }
  }
  
  result.textRef = textRef;
  
  // PRIORITY: If no Omni reference found, skip title extraction — mark as Not Found
  if (result.omniUrls.length === 0 && !textRef) {
    result.title = '';
    return result;
  }
  
  // Only extract title if we found an Omni reference
  result.title = extractTitle(text);
  return result;
}

// ── Menu: Set search criteria ────────────────────────────────────
function setSearchCriteria() {
  var ui;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { return; }
  var response = ui.prompt('Search Criteria', 'Enter search terms (comma-separated):\nCurrent: ' + SEARCH_TERMS, ui.ButtonSet.OK_CANCEL);
  if (response.getSelectedButton() === ui.Button.OK && response.getResponseText().trim()) {
    SEARCH_TERMS = response.getResponseText().trim();
    ui.alert('Search terms updated to: ' + SEARCH_TERMS);
  }
}

// ── Extract title from Jina markdown ─────────────────────────────
function extractTitle(text) {
  var lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var s = lines[i].trim();
    if (s.toLowerCase().indexOf('title:') === 0) { var t = s.substring(6).trim(); if (!t.endsWith('.pdf') && t.length > 5) return t; }
  }
  var h1 = [], found = false;
  for (var j = 0; j < lines.length; j++) {
    var s2 = lines[j].trim();
    if (s2.indexOf('# ') === 0) { h1.push(s2.substring(2).trim()); found = true; }
    else if (found && s2) break;
  }
  if (h1.length > 0) { var joined = h1.join(' ').trim(); if (joined.length > 10) return joined; }
  for (var k = 0; k < lines.length; k++) {
    var s3 = lines[k].trim();
    if (!s3 || s3.indexOf('http') === 0 || s3.indexOf('---') === 0 || s3.indexOf('URL Source') === 0 || s3.indexOf('Published') === 0 || s3.indexOf('Number of') === 0 || s3.indexOf('Markdown') === 0) continue;
    if (s3.length > 10 && s3.toLowerCase().indexOf('just a moment') === -1 && s3.toLowerCase().indexOf('attention required') === -1) return s3.substring(0, 200);
  }
  return '';
}

// ── Fix broken URLs in Jina output ───────────────────────────────
function fixBrokenURLs(text) {
  text = text.replace(/(https?:\/\/[^\s]+?)\s*\n\s*([a-z0-9_\-]+(?:\s*[\-_]\s*[a-z0-9_\-]+)*)/g, function(m, u, r) { return u + r.replace(/[\s]/g, ''); });
  text = text.replace(/(https?:\/\/[^\s]+?\/[a-z0-9_\-]+)\s*\n\s*(\/[a-z0-9_\-\/]+)/g, function(m, u, r) { return u + r.replace(/[\s]/g, ''); });
  return text;
}

// ── Extract calculator name from URL path ────────────────────────
function extractCalcName(path) {
  var parts = path.replace(/^\/|\/$/g, '').split('/').filter(function(p) { return p; });
  if (parts.length >= 2) {
    var name = parts[parts.length-1].replace(/[\-_]/g, ' ').replace(/\b\w/g, function(c) { return c.toUpperCase(); });
    var cat = parts[parts.length-2].replace(/[\-_]/g, ' ').replace(/\b\w/g, function(c) { return c.toUpperCase(); });
    return name + ' (' + cat + ')';
  }
  return parts.length ? parts[0].replace(/[\-_]/g, ' ').replace(/\b\w/g, function(c) { return c.toUpperCase(); }) : '';
}

// ── Custom menu ──────────────────────────────────────────────────
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Link Dissector')
    .addItem('Setup (first time)', 'setup')
    .addItem('Process New URLs Now', 'processNewURLs')
    .addItem('Set Search Criteria', 'setSearchCriteria')
    .addItem('Reprocess Selected Rows', 'processSelectedRows')
    .addToUi();
}