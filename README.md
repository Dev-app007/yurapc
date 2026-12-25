# BidCommand (YURAPC)

Tender intelligence, qualification, bid preparation, and rival analytics platform for **Yuratech Global Private Limited (YURAPC)**, Mumbai (`yurapc.com`).

## Core Goals
1. **Never miss a relevant tender** (multi-source intake, deduplication, corrigenda tracking, explainable matching, IST closing alerts).
2. **Raise technical qualification pass rate** (Hindi/English OCR + swappable AI extraction with source/page/snippet/confidence, editable `GO / FIX / NO-GO` rules, restrictive clause flagging, two-packet price-leak blocker).
3. **Understand what rivals bid, win, and charge** (published result analysis with sample sizes, rejection library with human-approved rule updates, post-award & EMD tracking).

## Non-Negotiable Rules
1. **No Portal Automation:** Never automate login, CAPTCHA, OTP, DSC digital signature, bid submission, or reverse auctions on any government portal.
2. **Approved Sources Only:** Intake only via licensed feed, forwarded alert emails, CSV/PDF upload, or lawyer-approved public pages (each toggleable On/Off; public pages locked until lawyer sign-off is stored).
3. **AI Evidence Trail:** Every AI-extracted field links to source document, page number, exact quote snippet, and confidence score.
4. **Explicit Editable Rules (`Missing = FIX`):** Missing, unclear, or unverified information always produces `FIX`, never `GO`. All 10 company certificates start `UNVERIFIED` until uploaded with number and expiry date; MSME starts `UNCONFIRMED`.
5. **Strict SI Partner Isolation & Anti-Price Coordination:** Database Row-Level Security (RLS) isolates each SI partner strictly to its own deals/MAF requests and blocks all cross-partner or rival pricing. Pricing Desk tables are database-locked to **Leadership** and **Finance** only.
6. **Immutable Audit Log & Zero Portal Secrets:** Append-only audit log; zero columns anywhere for portal passwords or DSC certificates.
7. **IST & INR:** All dates display in **IST (`Asia/Kolkata`)**; INR money formats in **Lakh** and **Crore**.

## Multi-Engine AI & Document Tools Architecture
- **Free Failover Relay ($0 Default):**
  - LLMs: `1. Google Gemini (Free)` (`gemini-3-flash-preview`) → `2. Groq (Free)` (`openai/gpt-oss-120b`) → `3. OpenRouter (:free)` (`openrouter/free`) → `4. Local Ollama` (`qwen2.5:7b-instruct`) → `5. Local Bilingual Rule Parser`
  - Hindi/English PDF & OCR: `1. Direct Digital PDF Reader (pypdf / PyMuPDF)` → `2. Docling + PaddleOCR` → `3. Surya OCR` → `4. Tesseract` → `5. Gemini Free Multimodal Scanned PDF OCR`
- **Paid Best-Result (Easy One-Click Activation Later):** Anthropic Claude, OpenAI GPT, Google Gemini Paid, Azure Document Intelligence, Google Document AI — kept `OFF` while running in `$0` Free Mode.

## Completed Build Status (All 4 Phases Live)
- **Phase 1 — Never Miss**
  - [x] **Step 1.1:** App shell, Light/Dark YURAPC theme, live Command Search (`Cmd+K`), IST/INR formatters, 7-role locks, Source Plug-in switches with Lawyer Gate, Audit Log + CSV export, Free AI/OCR Router, Phase 1 SQL schema.
  - [x] **Step 1.2:** CSV, PDF & Alert Email intake + Licensed Feed adapter + Portal/Bid-Number deduplication.
  - [x] **Step 1.3:** Corrigenda Before/After diff + Explainable Matching engine.
  - [x] **Step 1.4:** 10-stage Pipeline board/list (with mandatory skip reason) + filters, saved views, CSV export.
  - [x] **Step 1.5:** 7d / 3d / 24h IST deadline alerts, Home Action Center (live closings, live blockers, urgent actions), Daily Health Report with red failed-source alert.
- **Phase 2 — Qualify**
  - [x] **Step 2.1:** YURAPC product catalogue (`YD100`, `YA100`, `YW100`, `YM100`, `YT100`), MSME/Udyam status, and Certificate Vault (all 10 certs `UNVERIFIED` until uploaded with number & expiry; 90/60/30d expiry warnings).
  - [x] **Step 2.2:** Python FastAPI PDF/OCR worker (`worker/`) + Swappable Free/Paid AI JSON Extractor + `pypdf` digital PDF reader + ₹0 Gemini multimodal scanned-PDF failover.
  - [x] **Step 2.3:** Editable Eligibility Rules (`Missing = FIX`) + Best-Model & Specification Shortfall `GO / FIX / NO-GO` Matrix.
  - [x] **Step 2.4:** Restrictive Clause Detector + Representation Drafter (human-reviewed) + Urgent Buyer Clarification Workflow.
- **Phase 3 — Prepare & Price**
  - [x] **Step 3.1:** Bid Preparation Workspace with checklist, multi-role approvals, auto-filled annexures, Two-Packet Price-Leak Blocker, and PKZIP export.
  - [x] **Step 3.2:** Strict Database-Isolated SI Partner Portal (deal registrations & MAF deadlines, zero pricing exposure).
  - [x] **Step 3.3:** Confidential Pricing Desk (landed cost, GST, margin floor, past L1 benchmarks, RA walk-away floor — Leadership & Finance ONLY).
- **Phase 4 — Rivals & Results**
  - [x] **Step 4.1:** Published Results Importer + Rival Profiles with mandatory `(n = X)` sample sizes + Saved Views + CSV export.
  - [x] **Step 4.2:** Rejection Library (human approval required for rule changes) + Post-Award ePBG / Delivery / Penalty / Payment / EMD Refund Tracker.
  - [x] **Step 4.3:** Leadership Executive Dashboard (pipeline value, technical pass rate, win rate, loss reasons, executive CSV).

## Database & Quick Start
1. **Supabase Schema:**
   - Phase 1 foundation: [`supabase/migrations/202612250001_phase1_foundation.sql`](./supabase/migrations/202612250001_phase1_foundation.sql) + [`supabase/seed_sample.sql`](./supabase/seed_sample.sql)
   - Phases 2–4 consolidated idempotent setup script: [`supabase/setup_phases_2_to_4.sql`](./supabase/setup_phases_2_to_4.sql) (also one-click copyable inside `/admin` → **Supabase Database Readiness**).
2. **Start Both Local Services:**
```bash
# Terminal 1: Python PDF OCR & AI extraction worker (port 8001)
python3 -m uvicorn worker.app:app --host 127.0.0.1 --port 8001

# Terminal 2: BidCommand Next.js web app (port 3000)
npm run dev
```
3. **Verification Commands:**
```bash
npm run typecheck                                        # TypeScript verification
npm run lint                                             # ESLint check
npm test                                                 # 85 automated Vitest unit tests
python3 -m pytest worker/tests/test_ocr_and_extractor.py -v  # 6 automated Python OCR/AI tests
npm run build                                            # Production Next.js build
```
