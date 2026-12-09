const { makeEnv, folder } = require('./harness');
const H = {
  Cases: ['Case ID', 'Client Name', 'Client DOB', 'Date of Incident', 'Case Type', 'Responsible Attorney', 'Case Owner', 'Case Status', 'Drive Folder', 'Key Deadline', 'Deadline Type', 'Deadline Event ID', 'Notes'],
  Requests: ['Request ID', 'Case ID', 'Client Name', 'Request Type', 'Recipient Name', 'Recipient Type', 'Recipient Email', 'Reference Number', 'Send Method', 'Template', 'Status', 'Date Sent', 'Last Contact', 'Follow-ups Sent', 'Next Follow-up', 'Reply Date', 'Date Completed', 'Owner', 'Status Updated', 'Notes', 'Last Checked'],
};
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const ME = 'Daniel <me@vernyx.com>';
let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name); } };

function req(id, caseId, extra) {
  const row = H.Requests.map(() => '');
  const set = (k, v) => { row[H.Requests.indexOf(k)] = v; };
  set('Request ID', id); set('Case ID', caseId); set('Request Type', 'Medical Records');
  set('Recipient Name', 'St Mary'); set('Recipient Email', 'records@stmary.org'); set('Send Method', 'Email');
  Object.keys(extra || {}).forEach(k => set(k, extra[k]));
  return row;
}
function caseRow(id, extra) {
  const row = H.Cases.map(() => '');
  const set = (k, v) => { row[H.Cases.indexOf(k)] = v; };
  set('Case ID', id); set('Client Name', 'Client ' + id); set('Case Status', 'Open'); set('Drive Folder', 'https://drive/folders/' + id + 'xxxxxxxxxxxxxxxxxxxxxxxxxx');
  Object.keys(extra || {}).forEach(k => set(k, extra[k]));
  return row;
}
function settings(over) {
  const base = { FIRM_NAME: 'Vernyx', SENDER_NAME: 'Daniel', FIRM_EMAILS: 'me@vernyx.com', DIGEST_EMAIL: 'team@vernyx.com',
    CALENDAR_ID: 'primary', DEFAULT_FOLLOWUP_DAYS: 14, ESCALATE_AFTER_FOLLOWUPS: 2, DEADLINE_WARNING_DAYS: 30,
    AUTO_SEND: 'FALSE', ATTACH_AUTHORIZATION: 'TRUE', FOLLOWUP_CALENDAR_EVENTS: 'TRUE' };
  Object.assign(base, over || {});
  return [['Setting', 'Value', 'Description']].concat(Object.keys(base).map(k => [k, base[k], '']));
}
function env(o) {
  return makeEnv({
    sheets: {
      Cases: [H.Cases].concat(o.cases || [caseRow('VX-001')]),
      Requests: [H.Requests].concat(o.requests),
      Contacts: [['Recipient Name', 'Recipient Type', 'Records Email', 'Phone', 'Fax', 'Preferred Method', 'Follow-up Days', 'Special Instructions']].concat(o.contacts || []),
      Templates: [['Template', 'Subject', 'Body'], ['RECORDS_REQUEST', 'Records - {{Client Name}}', 'Body {{Request ID}}'], ['FOLLOW_UP', 'Follow-up - {{Client Name}}', 'We have not received the documents yet. {{Request ID}}']],
      Settings: settings(o.settings), Log: [['Timestamp', 'Action', 'Case ID', 'Request ID', 'Details']],
    },
    threads: o.threads, folders: o.folders || { [fid('VX-001')]: folder('VX-001', [], [folder('05 Authorizations', [{ name: 'Authorization.pdf', updated: daysAgo(1) }])]) }, existingDrafts: o.existingDrafts,
  });
}
const col = (e, id, k) => e.sheets.Requests.data.find(r => r[0] === id)[H.Requests.indexOf(k)];
const fid = id => id + 'xxxxxxxxxxxxxxxxxxxxxxxxxx';

// 1) Authorization only in case folder, 05 first, multiple -> note
{
  const auth = folder('05 Authorizations', [{ name: 'Authorization old.pdf', updated: daysAgo(30) }, { name: 'Authorization new.pdf', updated: daysAgo(1) }]);
  const caseF = folder('VX-001', [{ name: 'Authorization stray.pdf', updated: daysAgo(0) }], [folder('01 Medical Records'), auth]);
  const e = env({ requests: [req('REQ-0001', 'VX-001', { Status: 'Not Sent' })], folders: { [fid('VX-001')]: caseF } });
  e.ctx.createRequestDrafts();
  check('1 attaches newest file from 05 Authorizations', e.drafts[0] && e.drafts[0].o.attachments[0] === 'Authorization new.pdf');
  check('1 note says 2 authorization files', /2 authorization files/.test(col(e, 'REQ-0001', 'Notes')));
}

// 2) Exact ID: REQ-0001 must not read REQ-00010 thread
{
  const e = env({
    requests: [req('REQ-0001', 'VX-001', { Status: 'Sent - Waiting' })],
    threads: [
      { subject: 'Records - X [REQ-0001]', messages: [{ from: ME, date: daysAgo(3) }] },
      { subject: 'Records - Y [REQ-00010]', messages: [{ from: ME, date: daysAgo(20) }, { from: 'records@x.org', date: daysAgo(1) }] },
    ],
  });
  e.ctx.dailyCheck();
  check('2 REQ-0001 not marked as reply from REQ-00010 thread', col(e, 'REQ-0001', 'Status') === 'Sent - Waiting');
  check('2 hasRequestId_ exact', e.ctx.hasRequestId_('A [REQ-0001]', 'REQ-0001') && !e.ctx.hasRequestId_('A [REQ-00010]', 'REQ-0001') && !e.ctx.hasRequestId_('XREQ-0001', 'REQ-0001'));
}

// 3) No duplicate follow-up draft across two runs; existing draft respected
{
  const e = env({ requests: [req('REQ-0002', 'VX-001', { Status: 'Sent - Waiting' })],
    threads: [{ subject: 'Records [REQ-0002]', messages: [{ from: ME, date: daysAgo(20) }] }] });
  e.ctx.dailyCheck();
  e.ctx.dailyCheck();
  check('3 only one follow-up draft after two runs', e.drafts.length === 1);
  check('3 only one calendar reminder', e.events.length === 1);
  const e2 = env({ requests: [req('REQ-0003', 'VX-001', { Status: 'Sent - Waiting' })],
    threads: [{ subject: 'Records [REQ-0003]', messages: [{ from: ME, date: daysAgo(20) }] }],
    existingDrafts: [{ subject: 'Follow-up [REQ-0003]' }] });
  e2.ctx.dailyCheck();
  check('3 existing draft found, none created', e2.drafts.length === 0);
}

// 4) Out of office and bounce are not replies
{
  const e = env({ requests: [req('REQ-0004', 'VX-001', { Status: 'Sent - Waiting' }), req('REQ-0005', 'VX-001', { Status: 'Sent - Waiting' })],
    threads: [
      { subject: 'Records [REQ-0004]', messages: [{ from: ME, date: daysAgo(3) }, { from: 'jane@stmary.org', subject: 'Automatic reply: Records [REQ-0004]', date: daysAgo(2) }] },
      { subject: 'Records [REQ-0005]', messages: [{ from: ME, date: daysAgo(3) }, { from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)', date: daysAgo(3) }] },
    ] });
  e.ctx.dailyCheck();
  check('4 OOO not a reply', col(e, 'REQ-0004', 'Status') === 'Sent - Waiting');
  check('4 bounce not a reply', col(e, 'REQ-0005', 'Status') === 'Sent - Waiting');
  const html = e.mails[0].htmlBody;
  check('4 both listed in auto section', /Auto-replies and bounces \(not counted as replies\) \(2\)/.test(html) && /Bounce/.test(html));
}

// 5) Partial: no generic draft, listed for a person
{
  const e = env({ requests: [req('REQ-0006', 'VX-001', { Status: 'Partial - Waiting', 'Status Updated': daysAgo(19) })],
    threads: [{ subject: 'Records [REQ-0006]', messages: [{ from: ME, date: daysAgo(25) }, { from: 'records@stmary.org', date: daysAgo(20) }] }] });
  e.ctx.dailyCheck();
  check('5 partial stays partial', col(e, 'REQ-0006', 'Status') === 'Partial - Waiting');
  check('5 no "not received" draft', e.drafts.length === 0);
  check('5 listed in partial section', /Partial - follow-up due \(write it by hand\) \(1\)/.test(e.mails[0].htmlBody));
}

// 6) DEFAULT_FOLLOWUP_DAYS = 0 works
{
  const e = env({ settings: { DEFAULT_FOLLOWUP_DAYS: 0 }, requests: [req('REQ-0007', 'VX-001', { Status: 'Sent - Waiting' })],
    threads: [{ subject: 'Records [REQ-0007]', messages: [{ from: ME, date: new Date() }] }] });
  e.ctx.dailyCheck();
  check('6 zero days -> Follow-up Due today', col(e, 'REQ-0007', 'Status') === 'Follow-up Due');
}

// 7) Closed case removes deadline event
{
  const future = daysAgo(-20);
  const e = env({ cases: [caseRow('VX-001', { 'Key Deadline': future })], requests: [] });
  e.ctx.syncDeadlinesToCalendar();
  const evId = e.sheets.Cases.data[1][H.Cases.indexOf('Deadline Event ID')];
  check('7 event created', !!evId && e.events.length === 1);
  e.sheets.Cases.data[1][H.Cases.indexOf('Case Status')] = 'Closed';
  e.ctx.syncDeadlinesToCalendar();
  check('7 event deleted after close', e.events[0].deleted === true && e.sheets.Cases.data[1][H.Cases.indexOf('Deadline Event ID')] === '');
}

// 8) One bad row does not stop the others
{
  const e = env({
    cases: [caseRow('VX-001'), caseRow('VX-002')],
    requests: [req('REQ-0008', 'VX-002', { Status: 'Sent - Waiting' }), req('REQ-0009', 'VX-001', { Status: 'Sent - Waiting' })],
    threads: [{ subject: 'Records [REQ-0009]', messages: [{ from: ME, date: daysAgo(20) }] }],
    folders: { [fid('VX-001')]: folder('VX-001', [], [folder('05 Authorizations', [{ name: 'Authorization.pdf', updated: daysAgo(1) }])]) },
  });
  // VX-002 folder missing -> follow-up draft for REQ-0008 would throw (bad Drive link)
  e.sheets.Requests.data.find(r => r[0] === 'REQ-0008')[H.Requests.indexOf('Status')] = 'Sent - Waiting';
  e.ctx.GmailApp.search = (orig => q => q.indexOf('REQ-0008') !== -1 ? [{ getFirstMessageSubject: () => 'R [REQ-0008]', getMessages: () => [{ isDraft: () => false, getDate: () => daysAgo(20), getFrom: () => ME, getSubject: () => 'R [REQ-0008]', getHeader: () => '' }] }] : orig(q))(e.ctx.GmailApp.search);
  e.ctx.dailyCheck();
  check('8 good row still processed', col(e, 'REQ-0009', 'Status') === 'Follow-up Due');
  check('8 error listed in summary', /Errors - these rows were skipped \(1\)/.test(e.mails[0].htmlBody));
}

// 10) Escalation counts only follow-ups after the last real reply
{
  const e = env({ requests: [req('REQ-0011', 'VX-001', { Status: 'Sent - Waiting', 'Status Updated': daysAgo(15) })],
    threads: [{ subject: 'Records [REQ-0011]', messages: [
      { from: ME, date: daysAgo(60) }, { from: ME, date: daysAgo(45) }, { from: ME, date: daysAgo(30) },
      { from: 'records@stmary.org', date: daysAgo(16) } ] }] });
  e.ctx.dailyCheck();
  check('10 not escalated after a real reply', col(e, 'REQ-0011', 'Status') !== 'Escalate - Call');
  const e2 = env({ requests: [req('REQ-0012', 'VX-001', { Status: 'Sent - Waiting' })],
    threads: [{ subject: 'Records [REQ-0012]', messages: [{ from: ME, date: daysAgo(60) }, { from: ME, date: daysAgo(45) }, { from: ME, date: daysAgo(30) }] }] });
  e2.ctx.dailyCheck();
  check('10 escalates with 2 follow-ups and no reply', col(e2, 'REQ-0012', 'Status') === 'Escalate - Call');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
