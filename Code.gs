/**
 * Created by WiDaGarPa (William Daniel Garcia Parra) - December 2026
 * Copyright (c) 2026 WiDaGarPa. All rights reserved.
 */

/**
 * VENYX CASE REQUEST TRACKER - Google Apps Script - version 1.1
 * ------------------------------------------------------------
 * Runs ONLY inside the firm's Google Workspace (Sheets, Gmail, Drive, Calendar).
 * It does NOT send data to any external AI API (no UrlFetchApp, no Gemini API key).
 * Gemini is used by people, inside Gmail / Drive / Sheets, to review and polish.
 *
 * Tabs: Cases | Requests | Contacts | Templates | Settings | Dashboard | Log
 * Main jobs:
 *   1. Create one Drive folder per case (with standard subfolders)
 *   2. Create Gmail DRAFTS for new requests (records, bills, subrogation)
 *   3. Daily check: read Gmail, update status, flag follow-ups, create follow-up drafts
 *   4. Put legal deadlines in Calendar (red) and send a daily summary email
 *
 * Changes in 1.1:
 *   - Authorization file is searched only inside the case folder ("05 Authorizations" first).
 *     More than one file -> note in Notes.
 *   - Request IDs must match exactly (REQ-0001 never matches REQ-00010).
 *   - Existing Gmail drafts are read once per run, so no duplicate drafts.
 *   - Bounces and auto-replies (out of office) are not counted as replies.
 *   - "Partial - Waiting" never gets the "we have not received anything" draft.
 *   - A value of 0 in the settings is read as 0 (not as empty).
 *   - Closing a case, or clearing its deadline, removes the red Calendar event.
 *   - An error in one row does not stop the others; errors appear in the summary.
 *   - Complete stays green and Cancelled stays grey, even with an old date.
 *   - Escalation counts only follow-ups sent after the last real reply.
 */

// ---------- CONSTANTS ----------
const SHEETS = {
  CASES: 'Cases',
  REQUESTS: 'Requests',
  CONTACTS: 'Contacts',
  TEMPLATES: 'Templates',
  SETTINGS: 'Settings',
  DASHBOARD: 'Dashboard',
  LOG: 'Log',
};

const HEADERS = {
  Cases: ['Case ID', 'Client Name', 'Client DOB', 'Date of Incident', 'Case Type',
    'Responsible Attorney', 'Case Owner', 'Case Status', 'Drive Folder',
    'Key Deadline', 'Deadline Type', 'Deadline Event ID', 'Notes'],
  Requests: ['Request ID', 'Case ID', 'Client Name', 'Request Type', 'Recipient Name',
    'Recipient Type', 'Recipient Email', 'Reference Number', 'Send Method', 'Template',
    'Status', 'Date Sent', 'Last Contact', 'Follow-ups Sent', 'Next Follow-up',
    'Reply Date', 'Date Completed', 'Owner', 'Status Updated', 'Notes', 'Last Checked'],
  Contacts: ['Recipient Name', 'Recipient Type', 'Records Email', 'Phone', 'Fax',
    'Preferred Method', 'Follow-up Days', 'Special Instructions'],
  Templates: ['Template', 'Subject', 'Body'],
  Settings: ['Setting', 'Value', 'Description'],
  Log: ['Timestamp', 'Action', 'Case ID', 'Request ID', 'Details'],
};

const STATUS = {
  NOT_SENT: 'Not Sent',
  DRAFT: 'Draft Ready',
  WAITING: 'Sent - Waiting',
  DUE: 'Follow-up Due',
  ESCALATE: 'Escalate - Call',
  REPLY: 'Reply Received - Review',
  PARTIAL: 'Partial - Waiting',
  COMPLETE: 'Complete',
  CANCELLED: 'Cancelled',
};

const REQUEST_TYPES = ['Medical Records', 'Medical Bills', 'Subrogation / Lien', 'Other'];
const RECIPIENT_TYPES = ['Provider', 'Health Plan', 'Insurance', 'Other'];
const SEND_METHODS = ['Email', 'Fax', 'Mail', 'Portal', 'Phone'];
const CASE_STATUSES = ['Open', 'Treating', 'Demand Prep', 'Negotiation', 'Litigation', 'Closed'];
const AUTH_FOLDER = '05 Authorizations';
const CASE_SUBFOLDERS = ['01 Medical Records', '02 Medical Bills', '03 Subrogation & Liens',
  '04 Correspondence', AUTH_FOLDER];

const DEFAULT_TEMPLATE = {
  'Medical Records': 'RECORDS_REQUEST',
  'Medical Bills': 'BILLS_REQUEST',
  'Subrogation / Lien': 'SUBROGATION_NOTICE',
  'Other': 'RECORDS_REQUEST',
};

const DEFAULT_SETTINGS = [
  ['FIRM_NAME', 'Venyx Injury Law', 'Name used in email signatures'],
  ['SENDER_NAME', '', 'Your name for the signature'],
  ['FIRM_PHONE', '', 'Phone number for the signature'],
  ['FIRM_EMAILS', '', 'Comma-separated firm addresses that send requests (to tell our emails from replies)'],
  ['DIGEST_EMAIL', '', 'Who receives the daily summary (comma-separated)'],
  ['ROOT_FOLDER_ID', '', 'Link or ID of the Drive folder that holds all case folders'],
  ['CALENDAR_ID', 'primary', 'Calendar for deadlines and follow-ups (primary = your main calendar)'],
  ['DEFAULT_FOLLOWUP_DAYS', 14, 'Days to wait before the next follow-up (0 = due today, for testing)'],
  ['ESCALATE_AFTER_FOLLOWUPS', 2, 'Follow-ups with no answer (after the last real reply) before Escalate - Call'],
  ['DEADLINE_WARNING_DAYS', 30, 'Show case deadlines in the daily summary this many days before'],
  ['AUTO_SEND', 'FALSE', 'FALSE = create drafts only (recommended). TRUE = send automatically'],
  ['ATTACH_AUTHORIZATION', 'TRUE', 'Attach the file with "Authorization" in its name from the case folder'],
  ['FOLLOWUP_CALENDAR_EVENTS', 'TRUE', 'Create a calendar reminder when a follow-up becomes due'],
];

const DEFAULT_TEMPLATES = [
  ['RECORDS_REQUEST',
    'Medical Records Request - {{Client Name}}',
    'Hello {{Recipient Name}} Records Department,\n\n' +
    'Our office represents {{Client Name}} (date of birth: {{Client DOB}}) in a personal injury claim. ' +
    'Please send a complete copy of the medical records for the treatment related to the incident on {{Date of Incident}}, ' +
    'from {{Date of Incident}} to the present.\n\n' +
    'A signed HIPAA authorization is attached. If there is a fee, please send the invoice to this email address.\n\n' +
    'Please reply to this email and keep the reference {{Request ID}} in the subject line, so we can match your response to the right file.\n\n' +
    'Thank you,\n{{Sender Name}}\n{{Firm Name}}\n{{Firm Phone}}'],
  ['BILLS_REQUEST',
    'Itemized Billing Request - {{Client Name}}',
    'Hello {{Recipient Name}} Billing Department,\n\n' +
    'Our office represents {{Client Name}} (date of birth: {{Client DOB}}) in a personal injury claim. ' +
    'Please send an itemized statement of all charges, payments and adjustments for services from {{Date of Incident}} to the present ' +
    '(UB-04 / CMS-1500 or a full ledger).\n\n' +
    'A signed HIPAA authorization is attached. Account number (if available): {{Reference Number}}.\n\n' +
    'Please keep the reference {{Request ID}} in the subject line when you reply.\n\n' +
    'Thank you,\n{{Sender Name}}\n{{Firm Name}}\n{{Firm Phone}}'],
  ['SUBROGATION_NOTICE',
    'Notice of Representation and Subrogation Inquiry - {{Client Name}}',
    'Hello {{Recipient Name}} Subrogation / Recovery Department,\n\n' +
    'Our office represents {{Client Name}}, a member of your plan (member ID: {{Reference Number}}), in a personal injury claim ' +
    'related to an incident on {{Date of Incident}}. Please accept this email as notice of our representation and of a possible third-party recovery.\n\n' +
    'Please send us:\n1) your subrogation or reimbursement claim, if any;\n' +
    '2) an itemized list of the related payments made by the plan;\n' +
    '3) the plan documents that support your claim (for example, the Summary Plan Description).\n\n' +
    'Please keep the reference {{Request ID}} in the subject line when you reply.\n\n' +
    'Thank you,\n{{Sender Name}}\n{{Firm Name}}\n{{Firm Phone}}'],
  ['FOLLOW_UP',
    'Follow-up: {{Request Type}} Request - {{Client Name}}',
    'Hello,\n\n' +
    'I am following up on our request sent on {{Date Sent}} for {{Client Name}} (reference {{Request ID}}). ' +
    'We have not received the documents yet. Could you please confirm the status, or let us know if you need anything else from us?\n\n' +
    'Thank you,\n{{Sender Name}}\n{{Firm Name}}\n{{Firm Phone}}'],
];

// ---------- MENU ----------
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Venyx Tracker')
    .addItem('1) Set up tabs (first time only)', 'setupSheets')
    .addItem('2) Create case folders in Drive', 'createCaseFolders')
    .addItem('3) Create email drafts for new requests', 'createRequestDrafts')
    .addSeparator()
    .addItem('Run daily check now', 'dailyCheck')
    .addItem('Sync deadlines to Calendar', 'syncDeadlinesToCalendar')
    .addSeparator()
    .addItem('Install daily automation', 'installTriggers')
    .addToUi();
}

// Records WHEN a person changes a status (simple trigger, runs automatically).
function onEdit(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  if (sh.getName() !== SHEETS.REQUESTS || e.range.getRow() < 2) return;
  const statusCol = colOf_(sh, 'Status');
  const first = e.range.getColumn();
  const last = first + e.range.getNumColumns() - 1;
  if (statusCol < first || statusCol > last) return;
  const updatedCol = colOf_(sh, 'Status Updated');
  const completedCol = colOf_(sh, 'Date Completed');
  const now = new Date();
  for (let i = 0; i < e.range.getNumRows(); i++) {
    const row = e.range.getRow() + i;
    sh.getRange(row, updatedCol).setValue(now);
    const val = sh.getRange(row, statusCol).getValue();
    if (val === STATUS.COMPLETE && !sh.getRange(row, completedCol).getValue()) {
      sh.getRange(row, completedCol).setValue(now);
    }
  }
}

// ---------- 1) SETUP ----------
function setupSheets() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(HEADERS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]])
        .setFontWeight('bold').setBackground('#1f3864').setFontColor('#ffffff');
      sh.setFrozenRows(1);
    }
  });
  const settings = ss.getSheetByName(SHEETS.SETTINGS);
  if (settings.getLastRow() < 2) settings.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);
  const templates = ss.getSheetByName(SHEETS.TEMPLATES);
  if (templates.getLastRow() < 2) {
    templates.getRange(2, 1, DEFAULT_TEMPLATES.length, 3).setValues(DEFAULT_TEMPLATES).setWrap(true);
  }
  addValidations_(ss);
  addConditionalFormats_(ss);
  buildDashboard_(ss);
  const sheet1 = ss.getSheetByName('Sheet1');
  if (sheet1 && sheet1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sheet1);
  SpreadsheetApp.getUi().alert('Setup complete. Fill in the Settings tab before you continue.');
}

function addValidations_(ss) {
  const req = ss.getSheetByName(SHEETS.REQUESTS);
  const cases = ss.getSheetByName(SHEETS.CASES);
  const contacts = ss.getSheetByName(SHEETS.CONTACTS);
  setListValidation_(req, 'Status', Object.keys(STATUS).map(k => STATUS[k]), false);
  setListValidation_(req, 'Request Type', REQUEST_TYPES, false);
  setListValidation_(req, 'Recipient Type', RECIPIENT_TYPES, false);
  setListValidation_(req, 'Send Method', SEND_METHODS, false);
  setListValidation_(cases, 'Case Status', CASE_STATUSES, false);
  setListValidation_(contacts, 'Preferred Method', SEND_METHODS, false);
  setListValidation_(contacts, 'Recipient Type', RECIPIENT_TYPES, false);
  setRangeValidation_(req, 'Case ID', cases.getRange('A2:A'), false);
  setRangeValidation_(req, 'Recipient Name', contacts.getRange('A2:A'), true);
  ['Date Sent', 'Last Contact', 'Next Follow-up', 'Reply Date', 'Date Completed']
    .forEach(h => setFormat_(req, h, 'mm/dd/yyyy'));
  ['Status Updated', 'Last Checked'].forEach(h => setFormat_(req, h, 'mm/dd/yyyy hh:mm'));
  ['Client DOB', 'Date of Incident', 'Key Deadline'].forEach(h => setFormat_(cases, h, 'mm/dd/yyyy'));
}

// Rule ORDER matters: the first rule that matches wins.
// Complete (green) and Cancelled (grey) come first, so an old date never turns them red.
function addConditionalFormats_(ss) {
  const req = ss.getSheetByName(SHEETS.REQUESTS);
  const S = colLetter_(colOf_(req, 'Status'));
  const N = colLetter_(colOf_(req, 'Next Follow-up'));
  const range = req.getRange(2, 1, req.getMaxRows() - 1, req.getLastColumn());
  const rule = (formula, color, r) => SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied(formula).setBackground(color).setRanges([r]).build();
  req.setConditionalFormatRules([
    rule('=$' + S + '2="' + STATUS.COMPLETE + '"', '#d9ead3', range),
    rule('=$' + S + '2="' + STATUS.CANCELLED + '"', '#d9d9d9', range),
    rule('=$' + S + '2="' + STATUS.ESCALATE + '"', '#ea9999', range),
    rule('=$' + S + '2="' + STATUS.REPLY + '"', '#ffe599', range),
    rule('=AND($' + N + '2<>"",$' + N + '2<=TODAY())', '#f4cccc', range),
  ]);
  const cases = ss.getSheetByName(SHEETS.CASES);
  const D = colLetter_(colOf_(cases, 'Key Deadline'));
  const CS = colLetter_(colOf_(cases, 'Case Status'));
  const cRange = cases.getRange(2, 1, cases.getMaxRows() - 1, cases.getLastColumn());
  cases.setConditionalFormatRules([
    rule('=$' + CS + '2="Closed"', '#d9d9d9', cRange),
    rule('=AND($' + D + '2<>"",$' + D + '2-TODAY()<=30)', '#f4cccc', cRange),
  ]);
}

function buildDashboard_(ss) {
  const sh = ss.getSheetByName(SHEETS.DASHBOARD) || ss.insertSheet(SHEETS.DASHBOARD, 0);
  const req = ss.getSheetByName(SHEETS.REQUESTS);
  const S = colLetter_(colOf_(req, 'Status'));
  const N = colLetter_(colOf_(req, 'Next Follow-up'));
  const L = colLetter_(colOf_(req, 'Last Contact'));
  const lastCol = colLetter_(req.getLastColumn());
  const st = 'Requests!' + S + '2:' + S;
  sh.clear();
  const rows = [
    ['VENYX CASE TRACKER - DASHBOARD', ''],
    ['Open requests', '=COUNTIFS(Requests!B2:B,"<>",' + st + ',"<>' + STATUS.COMPLETE + '",' + st + ',"<>' + STATUS.CANCELLED + '")'],
    ['Overdue / due today', '=COUNTIFS(Requests!' + N + '2:' + N + ',"<="&TODAY(),Requests!' + N + '2:' + N + ',"<>")'],
  ];
  Object.keys(STATUS).forEach(k => rows.push([STATUS[k], '=COUNTIF(' + st + ',"' + STATUS[k] + '")']));
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  const qRow = rows.length + 2;
  sh.getRange(qRow, 1).setValue('Next 20 follow-ups (oldest first)').setFontWeight('bold');
  sh.getRange(qRow + 1, 1).setFormula(
    '=QUERY(Requests!A1:' + lastCol + ',"select A, B, C, E, ' + S + ', ' + L + ', ' + N +
    ' where ' + S + ' <> \'' + STATUS.COMPLETE + '\' and ' + S + ' <> \'' + STATUS.CANCELLED +
    '\' and ' + N + ' is not null order by ' + N + ' asc limit 20",1)');
}

// ---------- 2) CASE FOLDERS ----------
function createCaseFolders() {
  const s = getSettings_();
  if (!s.ROOT_FOLDER_ID) throw new Error('Add ROOT_FOLDER_ID in the Settings tab first.');
  const root = DriveApp.getFolderById(extractId_(s.ROOT_FOLDER_ID));
  const t = readTable_(SHEETS.CASES);
  let created = 0;
  const errors = [];
  t.rows.forEach(r => {
    const caseId = String(r[t.idx['Case ID']] || '').trim();
    if (!caseId || r[t.idx['Drive Folder']]) return;
    try {
      const name = caseId + ' - ' + r[t.idx['Client Name']];
      const existing = root.getFoldersByName(name);
      const folder = existing.hasNext() ? existing.next() : root.createFolder(name);
      CASE_SUBFOLDERS.forEach(sub => {
        if (!folder.getFoldersByName(sub).hasNext()) folder.createFolder(sub);
      });
      r[t.idx['Drive Folder']] = folder.getUrl();
      created++;
      log_('Folder created', caseId, '', name);
    } catch (err) {
      errors.push(caseId + ': ' + err.message);
      log_('ERROR creating folder', caseId, '', err.message);
    }
  });
  writeTable_(t);
  toast_(created + ' case folder(s) created.' + (errors.length ? ' ' + errors.length + ' error(s): see the Log tab.' : ''));
}

// ---------- 3) FIRST REQUEST: DRAFTS ----------
function createRequestDrafts() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const s = getSettings_();
    const cases = tableToMap_(SHEETS.CASES, 'Case ID');
    const contacts = tableToMap_(SHEETS.CONTACTS, 'Recipient Name');
    const templates = tableToMap_(SHEETS.TEMPLATES, 'Template');
    const draftIds = loadDraftIds_();
    const t = readTable_(SHEETS.REQUESTS);
    ensureRequestIds_(t);
    let count = 0;
    const errors = [];
    t.rows.forEach(r => {
      const g = h => r[t.idx[h]];
      const set = (h, v) => { r[t.idx[h]] = v; };
      const caseId = String(g('Case ID') || '').trim();
      const status = String(g('Status') || '');
      if (!caseId || (status && status !== STATUS.NOT_SENT)) return;
      try {
        // Fill blanks from the Contacts tab
        const contact = contacts[String(g('Recipient Name') || '').trim()] || {};
        if (!g('Recipient Email') && contact['Records Email']) set('Recipient Email', contact['Records Email']);
        if (!g('Recipient Type') && contact['Recipient Type']) set('Recipient Type', contact['Recipient Type']);
        if (!g('Send Method')) set('Send Method', contact['Preferred Method'] || 'Email');
        if (!status) set('Status', STATUS.NOT_SENT);

        const c = cases[caseId];
        if (!c) { log_('Skipped - Case ID not in Cases tab', caseId, g('Request ID'), ''); return; }
        set('Client Name', c['Client Name']);
        if (String(g('Send Method')) !== 'Email') return; // fax / mail / portal: a person sends it
        if (!g('Recipient Email')) { log_('Skipped - no recipient email', caseId, g('Request ID'), ''); return; }
        if (draftIds[g('Request ID')]) { set('Status', STATUS.DRAFT); return; } // a draft already exists

        const key = g('Template') || DEFAULT_TEMPLATE[g('Request Type')] || 'RECORDS_REQUEST';
        const tpl = templates[key];
        if (!tpl) { log_('Skipped - template not found', caseId, g('Request ID'), key); return; }

        const data = mergeData_(s, c, rowObj_(t, r));
        const subject = render_(tpl.Subject, data) + ' [' + g('Request ID') + ']';
        const body = render_(tpl.Body, data);
        const mail = buildMailOptions_(s, c, g('Request Type'));
        mail.notes.forEach(n => addNote_(t, r, n));

        if (s.AUTO_SEND) {
          GmailApp.sendEmail(g('Recipient Email'), subject, body, mail.options);
          set('Status', STATUS.WAITING);
          set('Date Sent', new Date());
          set('Last Contact', new Date());
        } else {
          GmailApp.createDraft(g('Recipient Email'), subject, body, mail.options);
          set('Status', STATUS.DRAFT);
        }
        draftIds[g('Request ID')] = true;
        set('Follow-ups Sent', 0);
        count++;
        log_(s.AUTO_SEND ? 'Request sent' : 'Draft created', caseId, g('Request ID'), g('Request Type') + ' -> ' + g('Recipient Name'));
      } catch (err) {
        errors.push(g('Request ID') + ': ' + err.message);
        log_('ERROR creating draft', caseId, g('Request ID'), err.message);
      }
    });
    writeTable_(t);
    toast_(count + (s.AUTO_SEND ? ' request(s) sent.' : ' draft(s) created. Review them in Gmail > Drafts.') +
      (errors.length ? ' ' + errors.length + ' error(s): see the Log tab.' : ''));
  } finally {
    lock.releaseLock();
  }
}

// ---------- 4) DAILY CHECK ----------
function dailyCheck() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const s = getSettings_();
    const cases = tableToMap_(SHEETS.CASES, 'Case ID');
    const contacts = tableToMap_(SHEETS.CONTACTS, 'Recipient Name');
    const templates = tableToMap_(SHEETS.TEMPLATES, 'Template');
    const draftIds = loadDraftIds_();
    const t = readTable_(SHEETS.REQUESTS);
    ensureRequestIds_(t);
    const today = startOfDay_(new Date());
    const digest = { replies: [], partial: [], due: [], escalate: [], manual: [], auto: [], errors: [] };

    t.rows.forEach(r => {
      const g = h => r[t.idx[h]];
      const caseId = String(g('Case ID') || '').trim();
      if (!caseId) return;
      try {
        checkRequestRow_(s, t, r, cases, contacts, templates, draftIds, today, digest);
      } catch (err) {
        digest.errors.push(g('Request ID') + ' | ' + caseId + ' - ' + err.message);
        log_('ERROR in daily check', caseId, g('Request ID'), err.message);
      }
    });

    writeTable_(t);
    let deadlines = [];
    try {
      deadlines = upcomingDeadlines_(s, today);
    } catch (err) {
      digest.errors.push('Deadlines list - ' + err.message);
    }
    sendDigest_(s, digest, deadlines);
    log_('Daily check', '', '', 'replies=' + digest.replies.length + ' partial=' + digest.partial.length +
      ' due=' + digest.due.length + ' manual=' + digest.manual.length + ' escalate=' + digest.escalate.length +
      ' auto=' + digest.auto.length + ' errors=' + digest.errors.length + ' deadlines=' + deadlines.length);
  } finally {
    lock.releaseLock();
  }
}

// Checks ONE request row. Any error here is caught by dailyCheck and listed in the summary.
function checkRequestRow_(s, t, r, cases, contacts, templates, draftIds, today, digest) {
  const g = h => r[t.idx[h]];
  const set = (h, v) => { r[t.idx[h]] = v; };
  const caseId = String(g('Case ID') || '').trim();
  const reqId = String(g('Request ID') || '');
  const status = String(g('Status') || STATUS.NOT_SENT);
  if (status === STATUS.COMPLETE || status === STATUS.CANCELLED) { set('Next Follow-up', ''); return; }

  const c = cases[caseId] || {};
  if (!g('Client Name') && c['Client Name']) set('Client Name', c['Client Name']);
  const isEmail = String(g('Send Method') || 'Email') === 'Email';
  const label = reqId + ' | ' + caseId + ' | ' + g('Client Name') + ' | ' + g('Request Type') + ' -> ' + g('Recipient Name');
  let followUpsForEscalation = Number(g('Follow-ups Sent')) || 0;

  if (isEmail) {
    const info = scanGmail_(reqId, s.FIRM_EMAILS);
    if (!info.firstSent) { // nothing sent yet
      if (draftIds[reqId] && status === STATUS.NOT_SENT) set('Status', STATUS.DRAFT);
      set('Last Checked', new Date());
      return;
    }
    set('Date Sent', info.firstSent);
    set('Follow-ups Sent', Math.max(0, info.sentCount - 1));
    set('Last Contact', laterOf_(info.lastSent, g('Last Contact')));
    followUpsForEscalation = info.followUpsSinceReply;

    // Bounces and auto-replies newer than our last email: listed apart, never counted as a reply.
    info.autoNotices
      .filter(n => n.date >= info.lastSent)
      .forEach(n => digest.auto.push(label + ' - ' + n.kind + ' on ' + fmtDate_(n.date) +
        (n.kind === 'Bounce' ? ' (email not delivered: check the address)' : '')));

    const reviewedAt = g('Status Updated') instanceof Date ? g('Status Updated') : null;
    if (info.lastReply && info.lastReply > info.lastSent && (!reviewedAt || info.lastReply > reviewedAt)) {
      set('Status', STATUS.REPLY);
      set('Reply Date', info.lastReply);
      set('Next Follow-up', '');
      set('Last Checked', new Date());
      digest.replies.push(label);
      return;
    }
    if (info.lastReply) set('Reply Date', info.lastReply);
  } else {
    if (!(g('Date Sent') instanceof Date)) { set('Last Checked', new Date()); return; }
    if (!(g('Last Contact') instanceof Date)) set('Last Contact', g('Date Sent'));
    if (g('Follow-ups Sent') === '' || g('Follow-ups Sent') === null) set('Follow-ups Sent', 0);
  }

  // A reply is waiting for a person: do not touch it.
  if (status === STATUS.REPLY) { digest.replies.push(label); set('Last Checked', new Date()); return; }

  const contact = contacts[String(g('Recipient Name') || '').trim()] || {};
  const interval = numOr_(contact['Follow-up Days'], s.DEFAULT_FOLLOWUP_DAYS);
  const base = laterOf_(g('Last Contact'), g('Reply Date'));
  const next = addDays_(startOfDay_(base), interval);
  set('Next Follow-up', next);
  let newStatus = status === STATUS.PARTIAL ? STATUS.PARTIAL : STATUS.WAITING;

  if (today >= next) {
    if (followUpsForEscalation >= s.ESCALATE_AFTER_FOLLOWUPS) {
      newStatus = STATUS.ESCALATE;
      digest.escalate.push(label + ' (' + followUpsForEscalation + ' follow-up(s) with no answer)');
    } else if (status === STATUS.PARTIAL) {
      // Something already arrived: a person writes exactly what is still missing.
      newStatus = STATUS.PARTIAL;
      digest.partial.push(label + ' - follow-up due. Write what is still missing (see Notes) and send it.');
    } else {
      newStatus = STATUS.DUE;
      if (isEmail) {
        const made = createFollowUpDraft_(draftIds, s, c, rowObj_(t, r), templates);
        digest.due.push(label + (made ? ' - new draft in Gmail' : ' - draft already in Gmail'));
      } else {
        digest.manual.push(label + ' - follow up by ' + g('Send Method'));
      }
    }
    if (s.FOLLOWUP_CALENDAR_EVENTS) {
      ensureFollowUpEvent_(s, reqId, reqId + ' | ' + caseId + ' | ' + g('Recipient Name'), next);
    }
  }
  set('Status', newStatus);
  set('Last Checked', new Date());
}

// Reads Gmail threads for ONE request ID. The ID must match exactly (REQ-0001 is not REQ-00010).
function scanGmail_(requestId, firmEmails) {
  const out = { firstSent: null, lastSent: null, sentCount: 0, lastReply: null,
    followUpsSinceReply: 0, autoNotices: [] };
  if (!requestId) return out;
  const threads = GmailApp.search('subject:"' + requestId + '"', 0, 30)
    .filter(th => hasRequestId_(th.getFirstMessageSubject(), requestId));
  const ourDates = [];
  threads.forEach(th => {
    th.getMessages().forEach(m => {
      if (m.isDraft()) return;
      const d = m.getDate();
      const from = String(m.getFrom()).toLowerCase();
      if (firmEmails.some(e => from.indexOf(e) !== -1)) {
        ourDates.push(d);
        return;
      }
      const kind = autoKind_(m);
      if (kind) { out.autoNotices.push({ kind: kind, date: d }); return; }
      if (!out.lastReply || d > out.lastReply) out.lastReply = d;
    });
  });
  ourDates.sort((a, b) => a - b);
  out.sentCount = ourDates.length;
  if (ourDates.length) {
    out.firstSent = ourDates[0];
    out.lastSent = ourDates[ourDates.length - 1];
  }
  out.followUpsSinceReply = out.lastReply
    ? ourDates.filter(d => d > out.lastReply).length
    : Math.max(0, ourDates.length - 1);
  return out;
}

// Returns 'Bounce', 'Auto-reply' or '' (a real reply).
function autoKind_(m) {
  const from = String(m.getFrom() || '').toLowerCase();
  const subj = String(m.getSubject() || '').toLowerCase();
  if (/mailer-daemon|postmaster/.test(from) ||
      /undeliver|delivery status notification|delivery has failed|mail delivery (failed|subsystem)|returned mail|failure notice|delivery failure/.test(subj)) {
    return 'Bounce';
  }
  let autoHeader = '';
  try {
    autoHeader = String(m.getHeader('Auto-Submitted') || '').toLowerCase();
    if (!autoHeader && (m.getHeader('X-Autoreply') || m.getHeader('X-Autorespond'))) autoHeader = 'auto-replied';
  } catch (err) { autoHeader = ''; }
  if ((autoHeader && autoHeader !== 'no') ||
      /automatic reply|auto-?reply|autoresponse|auto response|out of (the )?office|away from (the )?office|on vacation/.test(subj)) {
    return 'Auto-reply';
  }
  return '';
}

// True only if the subject has this exact ID (REQ-0001 does not match REQ-00010 or XREQ-0001).
function hasRequestId_(subject, requestId) {
  if (!subject || !requestId) return false;
  const esc = String(requestId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^A-Za-z0-9-])' + esc + '(?![0-9])').test(String(subject));
}

// Reads all Gmail drafts ONCE per run and returns the request IDs that already have a draft.
function loadDraftIds_() {
  const ids = {};
  GmailApp.getDrafts().forEach(d => {
    const subj = String(d.getMessage().getSubject() || '');
    (subj.match(/REQ-\d+/g) || []).forEach(id => { ids[id] = true; });
  });
  return ids;
}

function createFollowUpDraft_(draftIds, s, c, req, templates) {
  const reqId = req['Request ID'];
  if (draftIds[reqId]) return false;
  const tpl = templates['FOLLOW_UP'] || { Subject: 'Follow-up - {{Client Name}}', Body: 'Hello, I am following up on our request {{Request ID}}. Thank you.' };
  const data = mergeData_(s, c, req);
  const subject = render_(tpl.Subject, data) + ' [' + reqId + ']';
  const mail = buildMailOptions_(s, c, req['Request Type']);
  GmailApp.createDraft(req['Recipient Email'], subject, render_(tpl.Body, data), mail.options);
  draftIds[reqId] = true;
  log_('Follow-up draft created', req['Case ID'], reqId, req['Recipient Name']);
  return true;
}

// ---------- 5) CALENDAR ----------
function syncDeadlinesToCalendar() {
  const s = getSettings_();
  const cal = getCalendar_(s);
  const t = readTable_(SHEETS.CASES);
  t.rows.forEach(r => {
    const g = h => r[t.idx[h]];
    const caseId = String(g('Case ID') || '').trim();
    if (!caseId) return;
    try {
      const date = g('Key Deadline');
      const evId = g('Deadline Event ID');
      const active = date instanceof Date && g('Case Status') !== 'Closed';

      if (!active) {
        // Case closed or deadline cleared: remove the red event so it stops warning.
        if (evId) {
          try {
            const old = cal.getEventById(evId);
            if (old) old.deleteEvent();
          } catch (err) { /* already gone */ }
          r[t.idx['Deadline Event ID']] = '';
          log_('Deadline removed from Calendar', caseId, '', g('Case Status') === 'Closed' ? 'Case closed' : 'Deadline cleared');
        }
        return;
      }

      const title = 'DEADLINE: ' + (g('Deadline Type') || 'Key deadline') + ' | ' + caseId +
        ' | Atty: ' + (g('Responsible Attorney') || '');
      let ev = null;
      if (evId) {
        try { ev = cal.getEventById(evId); } catch (err) { ev = null; }
      }
      if (ev) {
        ev.setTitle(title);
        ev.setAllDayDate(date);
      } else {
        ev = cal.createAllDayEvent(title, date, { description: 'Created by Venyx Tracker. The attorney must confirm this date.' });
        r[t.idx['Deadline Event ID']] = ev.getId();
        log_('Deadline added to Calendar', caseId, '', fmtDate_(date));
      }
      ev.setColor(CalendarApp.EventColor.RED);
      ev.removeAllReminders();
      ev.addEmailReminder(40320); // 4 weeks before (Calendar maximum)
      ev.addEmailReminder(10080); // 1 week before
      ev.addPopupReminder(1440);  // 1 day before
    } catch (err) {
      log_('ERROR syncing deadline', caseId, '', err.message);
    }
  });
  writeTable_(t);
}

// One reminder per due follow-up: if an event for this ID exists since the due date, do nothing.
function ensureFollowUpEvent_(s, reqId, shortLabel, dueDate) {
  const cal = getCalendar_(s);
  const from = startOfDay_(dueDate);
  const to = addDays_(startOfDay_(new Date()), 1);
  const exists = cal.getEvents(from, to, { search: reqId })
    .some(ev => hasRequestId_(ev.getTitle(), reqId));
  if (exists) return;
  cal.createAllDayEvent('Follow-up due: ' + shortLabel, new Date()).setColor(CalendarApp.EventColor.YELLOW);
}

function getCalendar_(s) {
  return (!s.CALENDAR_ID || s.CALENDAR_ID === 'primary')
    ? CalendarApp.getDefaultCalendar()
    : CalendarApp.getCalendarById(s.CALENDAR_ID);
}

function upcomingDeadlines_(s, today) {
  const t = readTable_(SHEETS.CASES);
  const limit = addDays_(today, s.DEADLINE_WARNING_DAYS);
  const D = t.idx['Key Deadline'];
  return t.rows
    .filter(r => r[t.idx['Case ID']] && r[D] instanceof Date && r[t.idx['Case Status']] !== 'Closed' && r[D] <= limit)
    .sort((a, b) => a[D] - b[D])
    .map(r => (r[D] < today ? 'PAST DUE ' : '') + fmtDate_(r[D]) + ' | ' + r[t.idx['Case ID']] + ' | ' +
      r[t.idx['Client Name']] + ' | ' + (r[t.idx['Deadline Type']] || '') + ' | Atty: ' + (r[t.idx['Responsible Attorney']] || ''));
}

// ---------- 6) DAILY SUMMARY EMAIL ----------
function sendDigest_(s, d, deadlines) {
  if (!s.DIGEST_EMAIL) return;
  const section = (title, items, note) =>
    '<h3>' + title + ' (' + items.length + ')</h3>' + (note ? '<p><i>' + note + '</i></p>' : '') +
    (items.length ? '<ul>' + items.map(i => '<li>' + escapeHtml_(i) + '</li>').join('') + '</ul>' : '<p>None</p>');
  const html =
    '<p>Daily summary from the Venyx Case Tracker.</p>' +
    (d.errors.length ? section('Errors - these rows were skipped', d.errors,
      'The other rows were checked normally. Fix these rows (for example, a broken Drive link) and run the check again.') : '') +
    section('Deadlines in the next ' + s.DEADLINE_WARNING_DAYS + ' days - ATTORNEY REVIEW', deadlines,
      'The system only reminds. The attorney confirms every legal date.') +
    section('Replies received - a person must review', d.replies,
      'Open the reply, save the documents in the case folder, then change the status (Complete or Partial - Waiting).') +
    section('Partial - follow-up due (write it by hand)', d.partial,
      'Some documents already arrived. Write a short email that lists exactly what is still missing.') +
    section('Escalate - call the recipient', d.escalate,
      'Follow-ups after the last real reply got no answer. Call, then write the result in Notes and update Last Contact.') +
    section('Follow-ups due by email', d.due,
      'Review each draft in Gmail before sending. You can use Gemini in Gmail to adjust the text.') +
    section('Follow-ups due by fax / mail / portal / phone', d.manual, '') +
    section('Auto-replies and bounces (not counted as replies)', d.auto,
      'Out-of-office messages do not stop the follow-ups. A bounce means the email was not delivered: check the address.') +
    '<p><a href="' + SpreadsheetApp.getActive().getUrl() + '">Open the tracker</a></p>';
  const total = deadlines.length + d.replies.length + d.partial.length + d.escalate.length +
    d.due.length + d.manual.length + d.auto.length + d.errors.length;
  MailApp.sendEmail({
    to: s.DIGEST_EMAIL,
    subject: 'Venyx Tracker - ' + fmtDate_(new Date()) + ' - ' + total + ' item(s) need attention',
    htmlBody: html,
  });
}

// ---------- TRIGGERS ----------
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(tr => {
    if (['dailyCheck', 'syncDeadlinesToCalendar'].indexOf(tr.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('syncDeadlinesToCalendar').timeBased().everyDays(1).atHour(6).create();
  ScriptApp.newTrigger('dailyCheck').timeBased().everyDays(1).atHour(7).create();
  ScriptApp.newTrigger('dailyCheck').timeBased().everyDays(1).atHour(13).create();
  toast_('Automation installed: deadlines 6 AM, checks 7 AM and 1 PM (script time zone).');
}

// ---------- HELPERS ----------
function getSettings_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEETS.SETTINGS);
  const s = {};
  sh.getDataRange().getValues().slice(1).forEach(r => { if (r[0]) s[String(r[0]).trim()] = r[1]; });
  s.DEFAULT_FOLLOWUP_DAYS = numOr_(s.DEFAULT_FOLLOWUP_DAYS, 14);
  s.ESCALATE_AFTER_FOLLOWUPS = numOr_(s.ESCALATE_AFTER_FOLLOWUPS, 2);
  s.DEADLINE_WARNING_DAYS = numOr_(s.DEADLINE_WARNING_DAYS, 30);
  s.AUTO_SEND = toBool_(s.AUTO_SEND);
  s.ATTACH_AUTHORIZATION = toBool_(s.ATTACH_AUTHORIZATION);
  s.FOLLOWUP_CALENDAR_EVENTS = toBool_(s.FOLLOWUP_CALENDAR_EVENTS);
  s.FIRM_EMAILS = String(s.FIRM_EMAILS || Session.getEffectiveUser().getEmail())
    .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  s.FIRM_NAME = s.FIRM_NAME || 'Venyx Injury Law';
  return s;
}

// Number from a cell. Empty or not a number -> default. 0 stays 0.
function numOr_(v, def) {
  if (v === '' || v === null || v === undefined) return def;
  const n = Number(v);
  return isNaN(n) ? def : n;
}

// Returns { options, notes }. notes = warnings to write in the Notes column.
function buildMailOptions_(s, c, requestType) {
  const options = { name: s.SENDER_NAME ? s.SENDER_NAME + ' | ' + s.FIRM_NAME : s.FIRM_NAME };
  const notes = [];
  if (s.ATTACH_AUTHORIZATION && requestType !== 'Subrogation / Lien') {
    const auth = findAuthorization_(c['Drive Folder']);
    if (auth.file) {
      options.attachments = [auth.file.getBlob()];
      if (auth.count > 1) {
        notes.push('CHECK: ' + auth.count + ' authorization files found, newest attached (' + auth.file.getName() + ').');
      }
    } else {
      notes.push('NO AUTHORIZATION ATTACHED - check before sending.');
    }
  }
  return { options: options, notes: notes };
}

// Looks ONLY inside this case's folder: first "05 Authorizations", then the case folder,
// then its other subfolders. Never searches the rest of Drive.
function findAuthorization_(folderUrl) {
  if (!folderUrl) return { file: null, count: 0 };
  const caseFolder = DriveApp.getFolderById(extractId_(folderUrl));
  const ordered = [];
  const authSub = caseFolder.getFoldersByName(AUTH_FOLDER);
  if (authSub.hasNext()) ordered.push(authSub.next());
  ordered.push(caseFolder);
  const subs = caseFolder.getFolders();
  while (subs.hasNext()) {
    const f = subs.next();
    if (f.getName() !== AUTH_FOLDER) ordered.push(f);
  }
  for (let i = 0; i < ordered.length; i++) {
    const found = [];
    const it = ordered[i].searchFiles('title contains "Authorization" and trashed = false');
    while (it.hasNext()) found.push(it.next());
    if (found.length) {
      found.sort((a, b) => b.getLastUpdated() - a.getLastUpdated());
      return { file: found[0], count: found.length };
    }
  }
  return { file: null, count: 0 };
}

function addNote_(t, r, text) {
  const current = String(r[t.idx['Notes']] || '');
  if (current.indexOf(text) === -1) r[t.idx['Notes']] = (text + ' ' + current).trim();
}

function readTable_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  const values = sh.getDataRange().getValues();
  const headers = values.shift().map(h => String(h).trim());
  const idx = {};
  headers.forEach((h, i) => { idx[h] = i; });
  return { sh: sh, headers: headers, idx: idx, rows: values };
}

function writeTable_(t) {
  if (t.rows.length) t.sh.getRange(2, 1, t.rows.length, t.headers.length).setValues(t.rows);
}

function rowObj_(t, row) {
  const o = {};
  t.headers.forEach((h, i) => { o[h] = row[i]; });
  return o;
}

function tableToMap_(name, keyHeader) {
  const t = readTable_(name);
  const map = {};
  t.rows.forEach(r => {
    const k = String(r[t.idx[keyHeader]] || '').trim();
    if (k) map[k] = rowObj_(t, r);
  });
  return map;
}

function ensureRequestIds_(t) {
  let max = 0;
  t.rows.forEach(r => {
    const m = String(r[t.idx['Request ID']] || '').match(/REQ-(\d+)/);
    if (m) max = Math.max(max, Number(m[1]));
  });
  t.rows.forEach(r => {
    if (r[t.idx['Case ID']] && !r[t.idx['Request ID']]) {
      max++;
      r[t.idx['Request ID']] = 'REQ-' + String(max).padStart(4, '0');
    }
  });
}

function mergeData_(s, c, req) {
  const d = Object.assign({}, c, req, {
    'Sender Name': s.SENDER_NAME, 'Firm Name': s.FIRM_NAME, 'Firm Phone': s.FIRM_PHONE,
  });
  Object.keys(d).forEach(k => { if (d[k] instanceof Date) d[k] = fmtDate_(d[k]); });
  return d;
}

// Replaces {{Column Name}} with the value. Missing values show as [Column Name missing].
function render_(text, data) {
  return String(text || '').replace(/\{\{\s*([^}]+?)\s*\}\}/g, (m, key) =>
    (data[key] !== undefined && data[key] !== '' && data[key] !== null) ? data[key] : '[' + key + ' missing]');
}

function setListValidation_(sh, header, list, allowInvalid) {
  const c = colOf_(sh, header);
  if (!c) return;
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(list, true).setAllowInvalid(allowInvalid).build();
  sh.getRange(2, c, sh.getMaxRows() - 1, 1).setDataValidation(rule);
}

function setRangeValidation_(sh, header, range, allowInvalid) {
  const c = colOf_(sh, header);
  if (!c) return;
  const rule = SpreadsheetApp.newDataValidation().requireValueInRange(range, true).setAllowInvalid(allowInvalid).build();
  sh.getRange(2, c, sh.getMaxRows() - 1, 1).setDataValidation(rule);
}

function setFormat_(sh, header, format) {
  const c = colOf_(sh, header);
  if (c) sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat(format);
}

function colOf_(sh, header) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim()).indexOf(header) + 1;
}

function colLetter_(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function extractId_(v) {
  const m = String(v).match(/[-\w]{25,}/);
  return m ? m[0] : String(v).trim();
}

function toBool_(v) { return v === true || String(v).trim().toUpperCase() === 'TRUE'; }
function fmtDate_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'MM/dd/yyyy'); }
function startOfDay_(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function addDays_(d, n) { const x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
function laterOf_(a, b) {
  const A = a instanceof Date ? a : null;
  const B = b instanceof Date ? b : null;
  if (!A) return B;
  if (!B) return A;
  return A > B ? A : B;
}
function escapeHtml_(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function log_(action, caseId, reqId, details) {
  SpreadsheetApp.getActive().getSheetByName(SHEETS.LOG)
    .appendRow([new Date(), action, caseId || '', reqId || '', details || '']);
}
function toast_(msg) {
  try { SpreadsheetApp.getActive().toast(msg, 'Venyx Tracker', 8); } catch (e) { /* no UI in triggers */ }
}
