"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getPublicSupabaseConfig } from "./config";

/** Create a browser-side Supabase client when environment keys are configured. */
export function createSupabaseBrowserClient() {
  const { url, publishableKey } = getPublicSupabaseConfig();
  if (!url || !publishableKey) {
    return null;
  }
  return createBrowserClient(url, publishableKey);
}
