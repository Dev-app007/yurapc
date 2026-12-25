import type { UserRole } from "./roles";

const VALID_ROLES: Set<string> = new Set([
  "admin",
  "leadership",
  "bid_manager",
  "bid_executive",
  "product_presales",
  "finance",
  "si_partner",
]);

/**
 * Pure check for temporary local dev direct access.
 * Strictly disabled in production builds (`NODE_ENV === "production"`),
 * regardless of any other environment variable.
 */
export function isDevDirectAccessEnabled(env: {
  NODE_ENV?: string;
  BIDCOMMAND_DEV_DIRECT_ACCESS?: string;
}): boolean {
  if (env.NODE_ENV === "production") {
    return false;
  }
  return env.BIDCOMMAND_DEV_DIRECT_ACCESS?.trim().toLowerCase() === "true";
}

/**
 * Resolve preview role safely in dev direct-access mode so role restrictions
 * (Pricing Desk, SI Partner isolation, Admin source locks) still remain testable.
 */
export function resolveEffectiveDevRole(
  requestedPreviewRole: string | null | undefined,
  databaseRole: UserRole
): UserRole {
  const candidate = requestedPreviewRole?.trim();
  if (candidate && VALID_ROLES.has(candidate)) {
    return candidate as UserRole;
  }
  return databaseRole;
}
