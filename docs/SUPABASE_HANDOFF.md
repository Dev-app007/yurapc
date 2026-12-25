# Supabase Setup & Agent Handoff Instructions (Phases 1 → 4)

Follow these exact steps to finish database setup on a **$0 Free Plan** Supabase project for BidCommand (YURAPC).

## 1. Strict Rules
- **Free Tier Only ($0):** Use Supabase **Free Plan ($0/month)** only. Do not enable paid AI providers unless YURAPC explicitly switches them ON in `/admin`.
- **Protect Secrets:**
  - NEVER commit `.env.local` to Git (`.env*` is ignored by `.gitignore`).
  - NEVER print `SUPABASE_SECRET_KEY`, AI API keys, or database passwords into chat logs or responses.
- **Protect Guardrails:**
  - Keep `approved_public_page` (`is_enabled = false`) and all `paid` rows in `ai_provider_configs` (`is_enabled = false`) turned **OFF** until explicitly enabled by Admin/Legal.
  - Never add government portal credentials, passwords, OTPs, or DSC certificates.
- **Do Not Modify App Code (`src/` or `worker/`):** Only apply SQL in Supabase and verify `/admin` readiness.

## 2. Database Setup Steps
1. **Verify Phase 1 Tables (already applied if `/api/setup-status` reports `phase1.ready: true`):**
   - If starting fresh on a new Supabase project, run in order:
     1. `supabase/migrations/202612250001_phase1_foundation.sql`
     2. `supabase/seed_sample.sql`
2. **Apply Consolidated Phases 2, 3, and 4 Schema + Sample Seeds (One Paste):**
   - Open your Supabase project's **SQL Editor** (`/sql/new`).
   - Copy and run the entire consolidated idempotent script:
     - `supabase/setup_phases_2_to_4.sql`
   - That single script safely creates all Phase 2 (Catalogue, Vault, Extractions, Matrix, Representations, Clarifications), Phase 3 (Bid Workspaces, ZIP Exports, Isolated SI Partner Deals, Pricing Desk), and Phase 4 (Rivals, Rejection Library, Post-Award Contracts) tables, Row-Level Security policies, indexes, sample defaults (`[SAMPLE DATA]`), and reloads the Supabase Data API schema cache (`notify pgrst, 'reload schema'`).
3. **Verify in BidCommand:**
   - Open `http://localhost:3000/admin` (or call `GET /api/setup-status`).
   - Click **Re-check DB** — all 4 phase badges (**Phase 1**, **Phase 2**, **Phase 3**, **Phase 4**) should show **Live**.
   - *(Optional)* Click **Load [SAMPLE DATA] Tenders** on `/admin` if you want 4 clearly marked `[SAMPLE DATA]` GeM/CPPP/PSU tenders loaded before uploading real tenders.
   - Verify all 10 YURAPC certificates show **UNVERIFIED** and MSME shows **UNCONFIRMED** on `/workspace/catalogue-vault` until real certificate files, numbers, and expiry dates are uploaded.
4. **Before Public Production Deployment:**
   - Confirm `BIDCOMMAND_DEV_DIRECT_ACCESS=false` (never used in `NODE_ENV=production`) and verify Supabase Auth sign-in (`user_profiles`) + real email delivery (or SMTP) for your YURAPC team and SI Partners.
