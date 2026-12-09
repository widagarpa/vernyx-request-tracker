// Minimal fake Google Apps Script environment to test Code.gs logic.
const fs = require('fs');
const vm = require('vm');

function makeEnv(opts) {
  const sheets = {};
  const logs = [];
  const mails = [];
  const drafts = [];
  const events = [];
  let eventSeq = 0;

  function Range(sh, r, c, nr, nc) {
    return {
      setValues(v) { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { sh.data[r - 1 + i] = sh.data[r - 1 + i] || []; sh.data[r - 1 + i][c - 1 + j] = v[i][j]; } return this; },
      getValues() { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(((sh.data[r - 1 + i] || [])[c - 1 + j]) ?? ''); out.push(row); } return out; },
      setValue(v) { sh.data[r - 1] = sh.data[r - 1] || []; sh.data[r - 1][c - 1] = v; return this; },
      getValue() { return ((sh.data[r - 1] || [])[c - 1]) ?? ''; },
    };
  }
  function Sheet(name, data) {
    const sh = { name, data };
    sh.getName = () => name;
    sh.getDataRange = () => { const w = Math.max(...sh.data.map(x => x.length)); return Range(sh, 1, 1, sh.data.length, w); };
    sh.getRange = (r, c, nr, nc) => Range(sh, r, c, nr || 1, nc || 1);
    sh.appendRow = row => { if (name === 'Log') logs.push(row); sh.data.push(row); };
    sh.getLastColumn = () => Math.max(...sh.data.map(x => x.length));
    return sh;
  }
  Object.keys(opts.sheets).forEach(n => { sheets[n] = Sheet(n, opts.sheets[n]); });

  const ctx = {
    console, Date,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n], getUrl: () => 'https://sheet', toast() {} }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'me@vernyx.com' }), getScriptTimeZone: () => 'America/Denver' },
    Utilities: { formatDate: d => (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear() },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    MailApp: { sendEmail: m => mails.push(m) },
    GmailApp: {
      search: q => {
        const id = q.match(/"(.+)"/)[1];
        // Gmail-like loose match: return every thread whose subject merely contains the text
        return (opts.threads || []).filter(t => t.subject.indexOf(id) !== -1).map(t => ({
          getFirstMessageSubject: () => t.subject,
          getMessages: () => t.messages.map(m => ({
            isDraft: () => !!m.draft, getDate: () => m.date, getFrom: () => m.from,
            getSubject: () => m.subject || t.subject, getHeader: h => (m.headers || {})[h] || '',
          })),
        }));
      },
      getDrafts: () => (opts.existingDrafts || []).concat(drafts).map(d => ({ getMessage: () => ({ getSubject: () => d.subject }) })),
      createDraft: (to, subject, body, o) => drafts.push({ to, subject, body, o }),
      sendEmail() {},
    },
    DriveApp: { getFolderById: id => { if (!opts.folders[id]) throw new Error('Bad Drive link ' + id); return opts.folders[id]; } },
    CalendarApp: {
      EventColor: { RED: 'red', YELLOW: 'yellow' },
      getDefaultCalendar: () => ({
        getEvents: (from, to, o) => events.filter(e => !e.deleted && e.date >= from && e.date < to && e.title.indexOf(o.search) !== -1).map(e => ({ getTitle: () => e.title })),
        createAllDayEvent: (title, date) => { const e = { id: 'ev' + (++eventSeq), title, date }; events.push(e); return evObj(e); },
        getEventById: id => { const e = events.find(x => x.id === id && !x.deleted); return e ? evObj(e) : null; },
      }),
    },
  };
  function evObj(e) {
    return { getId: () => e.id, setColor() { return this; }, setTitle(t) { e.title = t; }, setAllDayDate(d) { e.date = d; },
      removeAllReminders() {}, addEmailReminder() {}, addPopupReminder() {}, deleteEvent() { e.deleted = true; } };
  }
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(require('path').join(__dirname, '..', 'Code.gs'), 'utf8'), ctx);
  return { ctx, sheets, logs, mails, drafts, events };
}

function folder(name, files, subfolders) {
  const f = {
    name, files: files || [], subs: subfolders || [],
    getName: () => name,
    getFoldersByName: n => iter(f.subs.filter(s => s.name === n)),
    getFolders: () => iter(f.subs),
    searchFiles: () => iter(f.files.filter(x => /authorization/i.test(x.name)).map(x => ({ getName: () => x.name, getLastUpdated: () => x.updated, getBlob: () => x.name }))),
  };
  return f;
}
function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; }

module.exports = { makeEnv, folder };
