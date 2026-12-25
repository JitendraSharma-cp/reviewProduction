/**
 * Feedback platform: Google Sheet connector.
 *
 * When a row's Status becomes Paid / Done / Delivered / Completed / Received, this posts the row to your webhook URL with the
 * secret in a header. One-way: the platform never writes to your sheet, and this script only writes its own two
 * columns (Request ID and Feedback Status). If the sheet has no Status column, "Set up" adds one with a dropdown.
 *
 * Setup is in README.md. The URL and secret live in Script Properties, never in the sheet or the code.
 */

var CONFIG = {
  // Header names are matched ignoring case and spaces. The first one found in row 1 is used.
  columns: {
    name: ['client name', 'customer name', 'name', 'client'],
    phone: ['whatsapp number', 'whatsapp', 'phone', 'mobile', 'mobile number', 'contact number'],
    service: ['service', 'project', 'project name', 'product', 'work'],
    status: ['status', 'payment status', 'job status'],
    requestId: ['request id', 'request_id'],
    result: ['feedback status', 'review status'],
  },
  // Status values that mean "ask for feedback now", compared ignoring case.
  triggerValues: ['paid', 'done', 'delivered', 'completed', 'received', 'payment received'],
  // The dropdown of a Status column that "Set up" adds. Only the trigger values above send anything.
  statusChoices: ['Pending', 'Paid', 'Done', 'Completed', 'Cancelled'],
  headerRow: 1,
  timeoutSeconds: 20,
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Feedback')
    .addItem('Send selected rows', 'sendSelectedRows')
    .addItem('Set up (run once)', 'setup')
    .addToUi();
}

/** Run once from the menu: checks the settings and installs the edit trigger. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var missing = ['WEBHOOK_URL', 'WEBHOOK_SECRET'].filter(function (k) { return !props.getProperty(k); });
  if (missing.length) {
    SpreadsheetApp.getUi().alert('Add these in Project Settings > Script Properties first: ' + missing.join(', '));
    return;
  }
  var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'handleEdit'; });
  if (!exists) ScriptApp.newTrigger('handleEdit').forSpreadsheet(SpreadsheetApp.getActive()).onEdit().create();
  addStatusColumn(SpreadsheetApp.getActiveSheet());
  SpreadsheetApp.getUi().alert('Ready. Setting a row\'s Status to Paid, Done, Delivered, Completed or Received now sends it.');
}

/** A sheet with no Status column gets one, with a dropdown so it is typed the same way every time. An existing one is left alone. */
function addStatusColumn(sheet) {
  if (!sheet.getLastColumn() || findColumns(sheet).status) return;
  var column = sheet.getLastColumn() + 1;
  sheet.getRange(CONFIG.headerRow, column).setValue('Status');
  if (!SpreadsheetApp.newDataValidation || !sheet.getMaxRows) return;
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(CONFIG.statusChoices, true).setAllowInvalid(true).build();
  sheet.getRange(CONFIG.headerRow + 1, column, sheet.getMaxRows() - CONFIG.headerRow, 1).setDataValidation(rule);
}

/** The installable edit trigger. Reacts only to the Status column. */
function handleEdit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var row = e.range.getRow();
  if (row <= CONFIG.headerRow || e.range.getNumRows() !== 1 || e.range.getNumColumns() !== 1) return;
  var cols = findColumns(sheet);
  if (!cols.status || e.range.getColumn() !== cols.status) return;
  if (!isTrigger(e.range.getValue())) return;
  processRow(sheet, row, cols);
}

/** Menu: send the selected rows, whatever their Status, e.g. to retry a failed one. */
function sendSelectedRows() {
  var sheet = SpreadsheetApp.getActiveSheet();
  var cols = findColumns(sheet);
  var range = sheet.getActiveRange();
  var first = Math.max(range.getRow(), CONFIG.headerRow + 1);
  var last = range.getRow() + range.getNumRows() - 1;
  var sent = 0;
  for (var row = first; row <= last; row++) {
    if (processRow(sheet, row, cols, true)) sent++;
  }
  SpreadsheetApp.getUi().alert(sent + ' row(s) sent.');
}

/** Sends one row. Returns true when the platform accepted it. */
function processRow(sheet, row, cols, force) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('WEBHOOK_URL');
  var secret = props.getProperty('WEBHOOK_SECRET');
  if (!url || !secret) {
    writeResult(sheet, row, cols, 'Not set up: add WEBHOOK_URL and WEBHOOK_SECRET');
    return false;
  }
  if (!cols.name || !cols.phone) {
    writeResult(sheet, row, cols, 'Missing Client Name or WhatsApp Number column');
    return false;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return false;
  try {
    var done = cols.result ? String(sheet.getRange(row, cols.result).getValue()) : '';
    // Already accepted earlier: never ask the same customer twice from one row.
    if (!force && /^sent/i.test(done)) return false;

    var requestId = cols.requestId ? String(sheet.getRange(row, cols.requestId).getValue() || '') : '';
    if (!requestId) {
      requestId = Utilities.getUuid();
      if (cols.requestId) sheet.getRange(row, cols.requestId).setValue(requestId);
    }
    var body = {
      event: 'sheet.row',
      event_id: requestId,
      client_name: String(sheet.getRange(row, cols.name).getValue() || '').trim(),
      whatsapp_number: String(sheet.getRange(row, cols.phone).getValue() || '').trim(),
      project_name: cols.service ? String(sheet.getRange(row, cols.service).getValue() || '').trim() : '',
      status: cols.status ? String(sheet.getRange(row, cols.status).getValue() || '').trim() : '',
      timestamp: new Date().toISOString(),
    };

    var outcome = post(url, secret, body);
    writeResult(sheet, row, cols, outcome.text);
    return outcome.ok;
  } finally {
    lock.releaseLock();
  }
}

function post(url, secret, body) {
  try {
    var response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-webhook-secret': secret },
      payload: JSON.stringify(body),
      muteHttpExceptions: true,
      followRedirects: false,
    });
    var code = response.getResponseCode();
    if (code >= 200 && code < 300) return { ok: true, text: 'Sent ' + stamp() };
    if (code === 401) return { ok: false, text: 'Failed: wrong secret' };
    if (code === 404) return { ok: false, text: 'Failed: wrong webhook URL' };
    if (code === 422) return { ok: false, text: 'Failed: check the name and WhatsApp number' };
    if (code === 429) return { ok: false, text: 'Retry later: too many requests' };
    return { ok: false, text: 'Retry later: server answered ' + code };
  } catch (err) {
    return { ok: false, text: 'Retry later: could not reach the server' };
  }
}

function isTrigger(value) {
  var v = String(value || '').trim().toLowerCase();
  return CONFIG.triggerValues.indexOf(v) !== -1;
}

function stamp() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd MMM yyyy HH:mm');
}

function writeResult(sheet, row, cols, text) {
  if (cols.result) sheet.getRange(row, cols.result).setValue(text);
}

/** Maps each wanted column to its 1-based index, by header name. Missing ones are 0. */
function findColumns(sheet) {
  var lastColumn = sheet.getLastColumn();
  var headers = lastColumn ? sheet.getRange(CONFIG.headerRow, 1, 1, lastColumn).getValues()[0] : [];
  var normalized = headers.map(function (h) { return String(h || '').toLowerCase().replace(/\s+/g, ' ').trim(); });
  var result = {};
  Object.keys(CONFIG.columns).forEach(function (key) {
    result[key] = 0;
    for (var i = 0; i < CONFIG.columns[key].length && !result[key]; i++) {
      var at = normalized.indexOf(CONFIG.columns[key][i]);
      if (at !== -1) result[key] = at + 1;
    }
  });
  return result;
}
