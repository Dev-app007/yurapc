# Supabase Setup & Agent Handoff Instructions (Phase 1, Step 1.1 → 1.2)

Follow these exact steps to connect BidCommand to a **$0 Free Plan** Supabase project for **`tarderdev25007@gmail.com`**.

## 1. Strict Rules
- **Free Tier Only ($0):** Use Supabase **Free Plan ($0/month)** only. Do not enable paid add-ons or paid AI providers.
- **Region:** Create project `bidcommand` in **South Asia (Mumbai)** (`ap-south-1`).
- **Protect Secrets:**
  - NEVER commit `.env.local` to Git (`.env*` is ignored by `.gitignore`).
  - NEVER print `SUPABASE_SECRET_KEY` or the database password into chat responses.
- **Protect Guardrails:**
  - Leave `approved_public_page` (`is_enabled = false`) and all `paid` rows in `ai_provider_configs` (`is_enabled = false`) turned **OFF**.
  - Never add government portal credentials, passwords, OTPs, or DSC certificates.
- **Do Not Modify App Code (`src/` or `tests/`):** Only provision Supabase, run the two SQL scripts below, create the Admin user profile, and populate `.env.local`.

## 2. Step-by-Step Execution
1. **Create or Verify the Supabase Project:**
   - Sign into Supabase as `tarderdev25007@gmail.com`.
   - Use or create organization `YURAPC` on the **Free** plan.
   - Create project `bidcommand` in region `ap-south-1` (Mumbai) if not yet created.
2. **Apply Phase 1 SQL Files in Exact Order:**
   - Run `supabase/migrations/202612250001_phase1_foundation.sql`
   - Run `supabase/seed_sample.sql`
   - Confirm:
     - `public.tender_sources` has **5** rows (`approved_public_page` has `is_enabled = false`).
     - `public.ai_provider_configs` has **13** rows (all `paid` rows have `is_enabled = false`).
     - Row-Level Security (RLS) is enabled on every `public.*` table.
3. **Create the First Admin Account:**
   - Create/invite the admin user in Supabase Auth (`tarderdev25007@gmail.com` or YURAPC admin email).
   - Insert the matching row into `public.user_profiles` with `role = 'admin'` and `is_active = true`.
4. **Update `.env.local`:**
   - Set these three values in `/Users/itech/.gemini/antigravity/scratch/bidcommand/.env.local` (leave AI keys blank for Phase 1):
     ```env
     NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
     NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>
     SUPABASE_SECRET_KEY=<sb_secret_...>
     ```
5. **Verify Before Handing Back:**
   - Restart `npm run dev` on port `3000` so Next.js reloads `.env.local`.
   - Run `npm test` (all 14 tests in `tests/step1-foundation.test.ts` must pass).
   - Check `git status` (working tree clean; `.env.local` not tracked).
   - Confirm `http://localhost:3000` shows the green **Supabase Connected** badge without printing any secret keys.
