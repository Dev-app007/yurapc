import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseConfig } from "./config";

/**
 * Server-only Supabase admin client using SUPABASE_SECRET_KEY.
 * NEVER import this module into any Client Component or expose this key to the browser.
 * Always verify user identity & role via `createSupabaseServerClient()` before performing privileged writes.
 */
export function createSupabaseAdminClient() {
  const { url } = getPublicSupabaseConfig();
  const secretKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    null;

  if (!url || !secretKey) {
    return null;
  }

  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
