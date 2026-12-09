# Task 4: AI Workflow Proposal – Venyx Injury Law

**1. What I would build, and in which tool**

A request tracker in **Google Sheets**, connected by **Apps Script** to the firm's Google Workspace tools:

- **Sheets:** one row per request: who we asked, what, when, status and next follow-up.
- **Drive:** one folder per case with standard subfolders (records, bills, liens, correspondence, authorizations).
- **Gmail:** request letters drafted from templates, with a code in the subject (e.g. REQ-0012) and the signed HIPAA authorization attached; a person sends them.
- **Calendar:** red events for case deadlines and a reminder when a follow-up is due.
- **Apps Script:** links everything and checks Gmail twice a day.

**2. How follow-ups get flagged so nothing slips**

- A reply is matched by its code → **Reply Received – Review**.
- No answer in 14 days (adjustable per provider) → **Follow-up Due**, with a draft and a reminder ready.
- Two follow-ups with no answer → **Escalate – Call**.
- Fax and portal requests follow the same dates. Out-of-office replies and bounces are not answers.
- One daily email lists what needs action, and overdue rows turn red.

**3. Where AI saves time, and where a person still checks**

- **AI saves time:** Gemini in Gmail summarizes replies and helps write follow-ups; Gemini in Drive shows what each case folder is missing. Health information only goes to Gemini inside Workspace; other AI tools never see it.
- **A person checks:** every email before it is sent, every document received, every legal deadline (the attorney confirms), and any lien or subrogation amount.

**4. What I would build in my first two weeks**

- **Week 1:** set up the tracker and templates, test with fake cases, load the 55 cases and their open requests, and create the case folders.
- **Week 2:** send or re-send overdue requests, turn on the daily checks, adjust follow-up times by provider, and train the team (15 minutes).

**Sample tracker (Requests tab):** Request ID · Case ID · Client · Request Type · Recipient · Method · Status · Date Sent · Last Contact · Follow-ups · Next Follow-up · Reply Date · Owner · Notes

*I have already built a working prototype (Apps Script code and setup guide) and can share it if you would like to review it.* — Daniel García · Created by WiDaGarPa
