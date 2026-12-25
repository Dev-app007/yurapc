import "server-only";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isDevDirectAccessEnabled, resolveEffectiveDevRole } from "@/lib/dev-auth";
import type { UserRole } from "@/lib/roles";

export interface AuthenticatedProfile {
  authenticated: true;
  devDirectAccess: boolean;
  userId: string;
  email: string;
  fullName: string;
  role: UserRole;
  databaseRole: UserRole;
}

export type AuthCheckResult =
  | AuthenticatedProfile
  | {
      authenticated: false;
      reason: string;
    };

/**
 * Verify the caller's Supabase Auth session and fetch their authoritative role from `public.user_profiles`.
 * When `NODE_ENV !== "production"` AND `BIDCOMMAND_DEV_DIRECT_ACCESS === "true"`, falls back cleanly
 * to the configured local Admin profile while still respecting preview role restrictions.
 */
export async function getAuthenticatedProfile(): Promise<AuthCheckResult> {
  const supabase = await createSupabaseServerClient();
  const admin = createSupabaseAdminClient();

  if (supabase) {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (!authError && user) {
      const reader = admin ?? supabase;
      const { data: profile, error: profileError } = await reader
        .from("user_profiles")
        .select("email, full_name, role, is_active")
        .eq("id", user.id)
        .maybeSingle();

      if (!profileError && profile && profile.is_active) {
        const dbRole = profile.role as UserRole;
        return {
          authenticated: true,
          devDirectAccess: false,
          userId: user.id,
          email: profile.email,
          fullName: profile.full_name,
          role: dbRole,
          databaseRole: dbRole,
        };
      }
    }
  }

  // Temporary local dev direct access (strictly blocked when NODE_ENV=production)
  if (isDevDirectAccessEnabled(process.env) && admin) {
    const { data: adminProfile } = await admin
      .from("user_profiles")
      .select("id, email, full_name, role, is_active")
      .eq("role", "admin")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (adminProfile) {
      const cookieStore = await cookies();
      const previewCookie = cookieStore.get("bidcommand_preview_role")?.value;
      const dbRole = adminProfile.role as UserRole;
      const effectiveRole = resolveEffectiveDevRole(previewCookie, dbRole);

      return {
        authenticated: true,
        devDirectAccess: true,
        userId: adminProfile.id,
        email: adminProfile.email,
        fullName: adminProfile.full_name,
        role: effectiveRole,
        databaseRole: dbRole,
      };
    }
  }

  return {
    authenticated: false,
    reason: supabase
      ? "Please sign in at /login first to perform live actions."
      : "Supabase is not configured in .env.local.",
  };
}

/**
 * Require an authenticated user whose authoritative (or dev-preview) role is inside `allowedRoles`.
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
