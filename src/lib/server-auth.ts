import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { UserRole } from "@/lib/roles";

export interface AuthenticatedProfile {
  authenticated: true;
  userId: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export type AuthCheckResult =
  | AuthenticatedProfile
  | {
      authenticated: false;
      reason: string;
    };

/**
 * Verify the caller's Supabase Auth session and fetch their authoritative role from `public.user_profiles`.
 * Never trusts client-supplied roles or editable user_metadata.
 */
export async function getAuthenticatedProfile(): Promise<AuthCheckResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      authenticated: false,
      reason: "Supabase is not configured in .env.local.",
    };
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      authenticated: false,
      reason: "Please sign in at /login first to perform live actions.",
    };
  }

  const admin = createSupabaseAdminClient();
  const reader = admin ?? supabase;

  const { data: profile, error: profileError } = await reader
    .from("user_profiles")
    .select("email, full_name, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError || !profile || !profile.is_active) {
    return {
      authenticated: false,
      reason: "Your account does not have an active BidCommand profile.",
    };
  }

  return {
    authenticated: true,
    userId: user.id,
    email: profile.email,
    fullName: profile.full_name,
    role: profile.role as UserRole,
  };
}

/**
 * Require an authenticated user whose authoritative role is inside `allowedRoles`.
 */
export async function requireRole(allowedRoles: UserRole[]): Promise<
  | { ok: true; profile: AuthenticatedProfile }
  | { ok: false; status: 401 | 403; error: string }
> {
  const result = await getAuthenticatedProfile();
  if (!result.authenticated) {
    return { ok: false, status: 401, error: result.reason };
  }
  if (!allowedRoles.includes(result.role)) {
    return {
      ok: false,
      status: 403,
      error: `Access blocked: Role "${result.role}" cannot perform this action.`,
    };
  }
  return { ok: true, profile: result };
}
