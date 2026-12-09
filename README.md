# Venyx Request Tracker

A Google Workspace system to track medical records requests, billing requests and subrogation notices for a personal injury law firm. Built with Google Sheets, Gmail, Drive, Calendar and Apps Script. HIPAA-aware: no external AI APIs; Gemini is used only inside Google Workspace.

## Files
- `Venyx_Task4_Proposal.md` – one-page proposal (Task 4 answer)
- `Venyx_Request_Tracker_Plan.md` – operating plan and self-install guide
- `Code.gs` – Google Apps Script code, version 1.1 (paste into Extensions → Apps Script)
- `tests/` – offline tests with a simulated Google environment (`node tests/run.js`)

## Features
- One tracker for every case and request
- One Drive folder per case with standard subfolders
- Request and follow-up emails prepared as Gmail drafts (a person reviews before sending)
- Automatic follow-up flags, reply detection and escalation
- Legal deadlines in Google Calendar with reminders
- Daily summary email for the team

---

**Created by WiDaGarPa** (William Daniel García Parra) · © 2026 WiDaGarPa. All rights reserved.
