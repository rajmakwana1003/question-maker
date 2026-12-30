# Question Maker

Standalone OTP Auth + Quiz Runner + Automatic Question File Saver.
This project is **completely isolated** from the parent project (`G#Q`): it has no shared code, no shared database, no shared `.env`, and saves all files strictly inside `Question Maker/data/`.

## Features
- **Number -> OTP -> Automatic Login or Sign Up**:
  - Enter a 10-digit mobile number and verify the SMS OTP.
  - Existing accounts log in immediately.
  - New numbers open the full Sign Up flow (**Citizen**, **College Student**, or **School Student**) with Gujarat District, Taluka, Standard (for School), and live Gujarat-wide College/School search.
  - Includes 1-click **Random Details Generator** for every category (**Random Citizen**, **Random College**, **Random School**, **Random Current Category**, or **Random Any Category**) in both the Web UI and CLI.
  - **Fresh Fingerprint & Synthetic Device Every Time**: Generates a brand-new random 32-char device fingerprint and randomized desktop OS/browser profile on every OTP request and quiz run (with optional per-request rotation), never exposing real PC details.
  - **Rotating Proxy System**: Supports `http://`, `https://`, `socks5://`, `socks5h://`, `socks4://`, `host:port`, `user:pass@host:port`, and `host:port:user:pass` proxies with per-request or per-session rotation, automatic failover, live proxy testing, and **Strict Proxy-Only Mode** (blocks direct IP if no proxy is available).
  - **Zero Personal Information Leaks**: Local vault uses `AES-256-GCM` encryption for proxies/accounts/usage, Incognito/Ephemeral mode keeps mobile numbers & tokens off disk, and saved question/session files never store full mobile numbers, DOBs, tokens, or proxy passwords.
- **Visible Account Manager & Cookie / Open Account**:
  - Every logged-in or signed-up account stays visible in the **Logged-In & Signed-Up Accounts** list (with optional **Save Across Reloads** encrypted AES-256-GCM persistence) until explicitly deleted.
  - Includes 1-click **Cookie / Open** modal (`token=...; auth_token=...`, Bearer JWT, `ggq:v1:session`, bookmarklet, and auto-login script for `https://quiz.g3q.ai/`) plus **Open Account Directly via Cookie / Token** in Step 1.
- **Fast Error-Free Delete Account & Max 3x Replay per Number**:
  - Supports deleting the active G3Q account in a single direct `DELETE /api/users/me` request (`verifyFirst: false` by default + parallel local cleanup and optional fresh OTP request) after saving quiz questions, when an account already played, or via 1-click **Fast Delete** buttons.
  - Enforces and tracks G3Q's **maximum 3 deletions per mobile number** (`Deletes: X / 3`) using keyed HMAC-SHA256 hashes inside encrypted `data/number_usage.enc.json` (never writing raw 10-digit numbers to disk).
  - Supports 1-click **Delete Account & Send New OTP (Play Again)** in Web UI and replay loop in CLI with a fresh synthetic fingerprint on each cycle.
- **Multi-Account Parallel Queue & Bulk Runner**:
  - Run multiple logged-in accounts, bulk-imported cookies/tokens, or user-owned multi-number OTP queues concurrently (`2–8` parallel workers) across your rotating proxies, with serialized question/bank writes and per-worker error isolation.
- **Authorized Own-Device SMS Webhook**:
  - Secret-protected local endpoint (`/api/sms-webhook/push`, configurable in **Proxies & Security**) where your own phone's SMS forwarder can push incoming G3Q OTP messages to auto-fill and auto-verify Step 2 or Parallel Batch OTP rows.
- **Automatic or Interactive Quiz Execution**:
  - Immediately starts (or resumes) the quiz session after Login / Sign Up.
  - Supports **Auto-Run & Save All Questions** (Fast ~18s capture or Official 50.02s Safe Pacing) and **Interactive Play & Save**.
- **Guaranteed Question File Saving**:
  - Every asked question is saved atomically to disk as it arrives and updated with the official server answer, readable answer text, and explanation:
    - `data/questions_bank.json` — Master deduplicated JSON bank of all unique questions
    - `data/all_asked_questions.jsonl` — Append-only JSON Lines log of every asked question
    - `data/quiz_sessions/<timestamp>_<mobile>_<sessionId>.json` — Complete JSON record per quiz
    - `data/quiz_sessions/<timestamp>_<mobile>_<sessionId>.txt` — Clean readable Q&A text file per quiz
    - `data/accounts.json` — Accounts authenticated inside Question Maker
  - Includes 1-click **JSON**, **CSV (Excel UTF-8 BOM)**, and **TXT** export from the Web UI.

## How to Run
### Web UI (Recommended)
```bash
cd "Question Maker"
npm start
```
Then open `http://localhost:4500` (or double-click `start.bat` on Windows).

### Terminal CLI
```bash
cd "Question Maker"
npm run cli
```

### Run Automated Tests
```bash
cd "Question Maker"
npm test
```
