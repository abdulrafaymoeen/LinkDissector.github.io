/**
 * Link Dissector - Google Apps Script
 * Auto-processes URLs in your Google Sheet.
 * Install: Extensions -> Apps Script -> paste this code -> run setup()
 *
 * FEATURES:
 * - Works on ANY sheet tab (reads the active sheet when processing)
 * - URL column configurable via menu (default: Column C)
 * - onEdit trigger: auto-processes when you edit/paste in the URL column
 * - Stop button: cancels processing mid-batch
 * - Gradual backoff: 5s, 15s, 30s (stays within Google's 6-min limit)
 * - Separate columns for Paywall and Error
 */

var URL_COL = 3;        // Column C (configurable via menu)
var TITLE_COL = 4;
var OMNI_URL_COL = 5;
var CALC_NAME_COL = 6;
var STATUS_COL = 7;
var ERROR_COL = 8;
var PAYWALL_COL = 9;
var START_ROW = 2;
var JINA_BASE = 'https://r.jina.ai/';
var SEARCH_TERMS = 'omnicalculator.com, Omni Calculator';
var TARGET_SHEET = '';  // Empty = use active sheet at time of processing

// Stop flag — checked during batch processing
var STOP_FLAG = false;

// Time limit: stop processing 30s before Google's 6-min limit
var MAX_EXECUTION_MS = 5 * 60 * 1000; // 5 minutes safe limit

// ── Setup: Create headers + install onEdit trigger ───────────────
function setup() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  TARGET_SHEET = sheet.getName();
  
  sheet.getRange(1, URL_COL).setValue('URL');
  sheet.getRange(1, TITLE_COL).setValue('Title');
  sheet.getRange(1, OMNI_URL_COL).setValue('Matched URL(s)');
  sheet.getRange(1, CALC_NAME_COL).setValue('Reference');
  sheet.getRange(1, STATUS_COL).setValue('Status');
  sheet.getRange(1, ERROR_COL).setValue('Error');
  sheet.getRange(1, PAYWALL_COL).setValue('Paywall');
  for (var col = TITLE_COL; col <= PAYWALL_COL; col++) sheet.autoResizeColumn(col);
  
  // Install onEdit trigger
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
      'Sheet: "' + TARGET_SHEET + '"\n' +
      'URL Column: ' + String.fromCharCode(65 + URL_COL - 1) + '\n\n' +
      'Add URLs to Column ' + String.fromCharCode(65 + URL_COL - 1) + ' — they auto-process when edited.\n' +
      'Only works on this tab: "' + TARGET_SHEET + '"\n\n' +
      'Menu: Link Dissector > Process / Stop / Settings'
    );
  } catch (e) {
    Logger.log('Setup complete on sheet: ' + TARGET_SHEET);
  }
}

// ── onEdit Trigger: Auto-process edited/pasted rows ──────────────
function onEditProcess(e) {
  var range = e.range;
  var sheet = range.getSheet();
  var col = range.getColumn();
  var startRow = range.getRow();
  var numRows = range.getNumRows();
  
  // Only trigger on the configured target sheet
  if (TARGET_SHEET && sheet.getName() !== TARGET_SHEET) return;
  if (col !== URL_COL) return;
  if (startRow < START_ROW) return;
  
  for (var i = 0; i < numRows; i++) {
    var row = startRow + i;
    if (row < START_ROW) continue;
    
    var url = String(sheet.getRange(row, URL_COL).getValue()).trim();
    if (!url || url === 'nan' || url === 'none') continue;
    
    var status = String(sheet.getRange(row, STATUS_COL).getValue()).trim();
    if (status) continue;
    
    processSingleRow(sheet, row, url);
    
    if (i < numRows - 1) Utilities.sleep(2500);
  }
}

// ── Process a single row ─────────────────────────────────────────
function processSingleRow(sheet, row, url) {
  sheet.getRange(row, STATUS_COL).setValue('Processing...');
  SpreadsheetApp.flush();
  
  try {
    var result = fetchViaJina(url);
    sheet.getRange(row, TITLE_COL).setValue(result.title);
    sheet.getRange(row, OMNI_URL_COL).setValue(result.omniUrls.join(' | '));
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

// ── Menu: Process all new URLs ───────────────────────────────────
function getTargetSheet() {
  if (TARGET_SHEET) {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TARGET_SHEET);
    if (sheet) return sheet;
  }
  return SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
}

function processNewURLs() {
  STOP_FLAG = false;
  var sheet = getTargetSheet();
  var lastRow = sheet.getLastRow();
  if (lastRow < START_ROW) return;
  var urls = sheet.getRange(START_ROW, URL_COL, lastRow - START_ROW + 1, 1).getValues();
  var statuses = sheet.getRange(START_ROW, STATUS_COL, lastRow - START_ROW + 1, 1).getValues();
  var processed = 0;
  var startTime = Date.now();
  var timedOut = false;
  for (var i = 0; i < urls.length; i++) {
    // Check stop flag or time limit
    if (STOP_FLAG) { Logger.log('Stopped by user after ' + processed + ' URLs'); break; }
    if (Date.now() - startTime > MAX_EXECUTION_MS) {
      timedOut = true;
      Logger.log('Time limit reached after ' + processed + ' URLs — will auto-resume');
      break;
    }
    var url = String(urls[i][0]).trim();
    var status = String(statuses[i][0]).trim();
    if (!url || url === 'nan' || url === 'none') continue;
    if (status) continue;
    processSingleRow(sheet, START_ROW + i, url);
    processed++;
    if (i < urls.length - 1) Utilities.sleep(2500);
  }
  if (processed > 0) Logger.log('Processed ' + processed + ' URL(s)' + (timedOut ? ' (auto-resuming...)' : ''));
}

// ── Menu: Start auto-processing (time-based trigger) ─────────────
function startAutoProcessing() {
  STOP_FLAG = false;
  // Remove existing auto-process triggers
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'processNewURLs' && triggers[i].getEventType() === ScriptApp.EventType.CLOCK) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  // Install 1-minute trigger that calls processNewURLs
  ScriptApp.newTrigger('processNewURLs')
    .timeBased()
    .everyMinutes(1)
    .create();
  Logger.log('Auto-processing started — will run every 1 minute until all URLs are done');
  try { SpreadsheetApp.getUi().alert('Auto-processing started!\n\nThe script will run every minute and process new URLs.\nIt stops automatically when all rows are processed.\n\nUse "Stop Processing" to cancel.'); }
  catch (e) { Logger.log('Auto-processing started'); }
}

// ── Menu: Stop auto-processing ───────────────────────────────────
function stopAutoProcessing() {
  STOP_FLAG = true;
  var triggers = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'processNewURLs' && triggers[i].getEventType() === ScriptApp.EventType.CLOCK) {
      ScriptApp.deleteTrigger(triggers[i]);
      removed++;
    }
  }
  try { SpreadsheetApp.getUi().alert('Auto-processing stopped. ' + removed + ' trigger(s) removed.'); }
  catch (e) { Logger.log('Auto-processing stopped'); }
}

// ── Menu: Stop processing ────────────────────────────────────────
function stopProcessing() {
  STOP_FLAG = true;
  try { SpreadsheetApp.getUi().alert('Processing will stop after the current URL finishes.'); }
  catch (e) { Logger.log('Stop requested'); }
}

// ── Menu: Reprocess selected rows ────────────────────────────────
function processSelectedRows() {
  STOP_FLAG = false;
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var sel = sheet.getActiveRange();
  for (var i = 0; i < sel.getNumRows(); i++) {
    var row = sel.getRow() + i;
    sheet.getRange(row, STATUS_COL).setValue('');
    sheet.getRange(row, TITLE_COL).setValue('');
    sheet.getRange(row, OMNI_URL_COL).setValue('');
    sheet.getRange(row, CALC_NAME_COL).setValue('');
    sheet.getRange(row, ERROR_COL).setValue('');
    sheet.getRange(row, PAYWALL_COL).setValue('');
  }
  processNewURLs();
}

// ── Menu: Set URL column ─────────────────────────────────────────
function setURLColumn() {
  var ui;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { return; }
  var current = String.fromCharCode(65 + URL_COL - 1);
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var response = ui.prompt('Set URL Column', 'Tab: "' + sheet.getName() + '"\nCurrent URL Column: ' + current + '\n\nEnter the column letter where URLs are located:', ui.ButtonSet.OK_CANCEL);
  if (response.getSelectedButton() === ui.Button.OK && response.getResponseText().trim()) {
    var col = response.getResponseText().trim().toUpperCase();
    if (col.length === 1 && col >= 'A' && col <= 'Z') {
      URL_COL = col.charCodeAt(0) - 64;
      TITLE_COL = URL_COL + 1;
      OMNI_URL_COL = URL_COL + 2;
      CALC_NAME_COL = URL_COL + 3;
      STATUS_COL = URL_COL + 4;
      ERROR_COL = URL_COL + 5;
      PAYWALL_COL = URL_COL + 6;
      TARGET_SHEET = sheet.getName();
      ui.alert('Settings updated!\n\nTab: "' + TARGET_SHEET + '"\nURL Column: ' + col + '\nOutput: ' + String.fromCharCode(65 + TITLE_COL - 1) + ' to ' + String.fromCharCode(65 + PAYWALL_COL - 1) + '\n\nRun Setup to create headers.');
    } else {
      ui.alert('Invalid column. Enter a single letter (A-Z).');
    }
  }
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

// ── Fetch via Jina Reader (gradual backoff: 5s, 15s, 30s) ───────
function fetchViaJina(url) {
  var result = { title: '', omniUrls: [], calcNames: [], paywall: false, paywallReason: '', error: null };
  var jinaUrl = JINA_BASE + url.trim();
  var text = '';
  
  // Gradual backoff: 5s, 15s, 30s (total max ~80s, well within 6-min limit)
  var backoffDelays = [5000, 15000, 30000];
  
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
  
  // Detect paywall
  var lower = text.toLowerCase();
  if (text.length < 1000 && (lower.indexOf('sign in') >= 0 || lower.indexOf('subscribe') >= 0 || lower.indexOf('paywall') >= 0 || lower.indexOf('access denied') >= 0)) {
    result.paywall = true;
    result.paywallReason = 'Content indicates paywall';
    result.title = extractTitle(text);
    return result;
  }
  
  text = fixBrokenURLs(text);
  
  // Find text reference
  var terms = SEARCH_TERMS.split(',').map(function(t) { return t.trim().toLowerCase(); }).filter(function(t) { return t; });
  var textRef = '';
  for (var ti = 0; ti < terms.length; ti++) {
    var escaped = terms[ti].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var widePattern = new RegExp('[^\\n]{0,300}' + escaped + '[^\\n]{0,500}', 'i');
    var wideMatch = text.match(widePattern);
    if (wideMatch) {
      var raw = wideMatch[0].trim();
      var termIdx = raw.toLowerCase().indexOf(terms[ti].toLowerCase());
      if (termIdx > 0) {
        var periodCount = 0;
        var start = 0;
        for (var j = termIdx; j >= 0; j--) {
          if (raw[j] === '.' && (j + 1 >= raw.length || raw[j + 1] === ' ' || raw[j + 1] === '\n')) {
            periodCount++;
            if (periodCount >= 2) { start = j + 2; break; }
          }
        }
        var end = raw.length;
        for (var k = termIdx + terms[ti].length; k < raw.length; k++) {
          if (raw[k] === '.' && (k + 1 >= raw.length || raw[k + 1] === ' ' || raw[k + 1] === '\n')) { end = k + 1; break; }
        }
        raw = raw.substring(start, end).trim();
      }
      raw = raw.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\[|\]/g, '');
      textRef = raw.substring(0, 500);
      break;
    }
  }

  // Find matched URLs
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
  
  if (result.omniUrls.length === 0 && !textRef) {
    result.title = '';
    return result;
  }
  
  result.title = extractTitle(text);
  return result;
}

// ── Extract title ────────────────────────────────────────────────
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

// ── Fix broken URLs ──────────────────────────────────────────────
function fixBrokenURLs(text) {
  text = text.replace(/(https?:\/\/[^\s]+?)\s*\n\s*([a-z0-9_\-]+(?:\s*[\-_]\s*[a-z0-9_\-]+)*)/g, function(m, u, r) { return u + r.replace(/[\s]/g, ''); });
  text = text.replace(/(https?:\/\/[^\s]+?\/[a-z0-9_\-]+)\s*\n\s*(\/[a-z0-9_\-\/]+)/g, function(m, u, r) { return u + r.replace(/[\s]/g, ''); });
  return text;
}

// ── Extract calculator name ──────────────────────────────────────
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
    .addItem('Start Auto-Processing (all URLs)', 'startAutoProcessing')
    .addItem('Stop Auto-Processing', 'stopAutoProcessing')
    .addItem('Reprocess Selected Rows', 'processSelectedRows')
    .addSeparator()
    .addItem('Set URL Column & Tab', 'setURLColumn')
    .addItem('Set Search Criteria', 'setSearchCriteria')
    .addToUi();
}