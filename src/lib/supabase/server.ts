import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { getPublicSupabaseConfig } from "./config";

/** Create a per-request Supabase Server Client respecting Row-Level Security (RLS). */
export async function createSupabaseServerClient() {
  const { url, publishableKey } = getPublicSupabaseConfig();
  if (!url || !publishableKey) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Safe no-op when called inside a read-only Server Component render.
        }
      },
    },
  });
}
