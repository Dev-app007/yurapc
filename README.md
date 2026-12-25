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
  - LLMs: `1. Google Gemini (Free)` → `2. Groq (Free)` → `3. OpenRouter (:free)` → `4. Local Ollama (optional)`
  - Hindi/English PDF & OCR: `1. Direct Digital PDF Reader` → `2. Docling + PaddleOCR` → `3. Surya OCR` → `4. Tesseract`
- **Paid Best-Result (Easy One-Click Activation Later):** Anthropic Claude, OpenAI GPT, Google Gemini Paid, Azure Document Intelligence, Google Document AI — kept `OFF` while running in `$0` Free Mode.

## Build Progress
- **Phase 1 — Never Miss**
  - [x] **Step 1.1:** App shell, Light/Dark YURAPC theme, Command Search, IST/INR formatters, 7-role locks, Source Plug-in switches with Lawyer Gate, Audit Log + CSV export, Free AI/OCR Router blueprint, Phase 1 SQL schema & 14 automated tests.
  - [x] **Step 1.2:** CSV, PDF & Alert Email intake + Licensed Feed adapter + Portal/Bid-Number deduplication.
  - [x] **Step 1.3:** Corrigenda Before/After diff + Explainable Matching engine.
  - [x] **Step 1.4:** 10-stage Pipeline board/list (with mandatory skip reason) + filters, saved views, exports.
  - [x] **Step 1.5:** 7d / 3d / 24h IST deadline alerts, Home Action Center, Daily Health Report with red failed-source alert.
- **Phase 2 — Qualify**
  - [x] **Step 2.1:** YURAPC product catalogue (`YD100`, `YA100`, `YW100`, `YM100`, `YT100`), MSME/Udyam status, and Certificate Vault (all 10 certs `UNVERIFIED` until uploaded with number & expiry; 90/60/30d expiry warnings).
  - [ ] **Step 2.2:** Python PDF/OCR worker (Hindi/English) + Swappable Free/Paid AI JSON Extractor with page, snippet & confidence score.
  - [ ] **Step 2.3:** Editable Eligibility Rules (`Missing = FIX`) + Best-Model & Shortfall Matrix.
  - [ ] **Step 2.4:** Restrictive Clause Detector + Representation Drafter + Urgent Clarification Workflow.
- **Phase 3 — Prepare & Price:** Bid workspace, Two-Packet Price-Leak Blocker & ZIP pack, SI Partner Portal, Leadership/Finance-only Pricing Desk.
- **Phase 4 — Rivals & Results:** Published result importer, Rival Profiles (`n = sample size`), Rejection Library (human-approved rule updates), Post-award & EMD tracker, Leadership dashboard.

## Important Repository Files
- Next-step Supabase setup guide for agents: [`docs/SUPABASE_HANDOFF.md`](./docs/SUPABASE_HANDOFF.md)
- Phase 1 database migration: [`supabase/migrations/202612250001_phase1_foundation.sql`](./supabase/migrations/202612250001_phase1_foundation.sql)
- Default plug-ins & AI/OCR seed: [`supabase/seed_sample.sql`](./supabase/seed_sample.sql)
- Environment template: [`.env.example`](./.env.example)
- Phase 1 rule & security tests: [`tests/step1-foundation.test.ts`](./tests/step1-foundation.test.ts)

## Local Commands
```bash
npm run typecheck   # TypeScript verification
npm run lint        # ESLint check
npm test            # Vitest automated rule & security tests
npm run build       # Production Next.js build check
npm run dev         # Start local server at http://localhost:3000
```
