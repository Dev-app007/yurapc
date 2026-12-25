export interface SupabaseConnectionStatus {
  configured: boolean;
  urlHost: string | null;
  hasPublishableKey: boolean;
  hasSecretKey: boolean;
}

/**
 * Resolve public Supabase settings safely.
 * Supports modern Publishable keys (preferred) and legacy anon keys for compatibility.
 */
export function getPublicSupabaseConfig(): {
  url: string | null;
  publishableKey: string | null;
} {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || null;
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    null;

  return { url, publishableKey };
}

/**
 * Server-only safe connection summary. Never returns raw secret keys to any caller.
 */
export function getSupabaseConnectionStatus(): SupabaseConnectionStatus {
  const { url, publishableKey } = getPublicSupabaseConfig();
  const secretKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    null;

  let urlHost: string | null = null;
  if (url) {
    try {
      urlHost = new URL(url).host;
    } catch {
      urlHost = null;
    }
  }

  return {
    configured: Boolean(urlHost && publishableKey),
    urlHost,
    hasPublishableKey: Boolean(publishableKey),
    hasSecretKey: Boolean(secretKey),
  };
}
