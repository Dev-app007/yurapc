export type UserRole =
  | "admin"
  | "leadership"
  | "bid_manager"
  | "bid_executive"
  | "product_presales"
  | "finance"
  | "si_partner";

export interface RoleDefinition {
  key: UserRole;
  label: string;
  plainDescription: string;
  isInternal: boolean;
}

export const ROLE_DEFINITIONS: Record<UserRole, RoleDefinition> = {
  admin: {
    key: "admin",
    label: "Admin",
    plainDescription: "Manages users, roles, SI partners, source plug-ins, AI router, and audit logs.",
    isInternal: true,
  },
  leadership: {
    key: "leadership",
    label: "Leadership",
    plainDescription: "Executive dashboard, Go/No-Go sign-off, Pricing Desk, and rival insights.",
    isInternal: true,
  },
  bid_manager: {
    key: "bid_manager",
    label: "Bid Manager",
    plainDescription: "Owns pipeline, eligibility rules, partner MAF approvals, and bid packs.",
    isInternal: true,
  },
  bid_executive: {
    key: "bid_executive",
    label: "Bid Executive",
    plainDescription: "Runs tender intake, corrigenda checks, checklists, and buyer clarifications.",
    isInternal: true,
  },
  product_presales: {
    key: "product_presales",
    label: "Product / Pre-sales",
    plainDescription: "Maintains YURAPC catalogue, model matching, and spec shortfall reviews.",
    isInternal: true,
  },
  finance: {
    key: "finance",
    label: "Finance",
    plainDescription: "Operates Pricing Desk, turnover certs, EMD/ePBG, and post-award payments.",
    isInternal: true,
  },
  si_partner: {
    key: "si_partner",
    label: "SI Partner",
    plainDescription: "External reseller seeing ONLY their own deal registrations and MAF requests.",
    isInternal: false,
  },
};

export interface NavItem {
  id: string;
  label: string;
  href: string;
  phaseBadge: "Live" | "Phase 1" | "Phase 2" | "Phase 3" | "Phase 4";
  section: "workspace" | "catalog_rules" | "intelligence" | "admin";
  roles: UserRole[];
}

export const ALL_INTERNAL_ROLES: UserRole[] = [
  "admin",
  "leadership",
  "bid_manager",
  "bid_executive",
  "product_presales",
  "finance",
];

export const NAVIGATION_ITEMS: NavItem[] = [
  {
    id: "home",
    label: "Home Action Center",
    href: "/",
    phaseBadge: "Live",
    section: "workspace",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "tenders",
    label: "Tenders & Pipeline",
    href: "/workspace/tenders",
    phaseBadge: "Phase 1",
    section: "workspace",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "intake",
    label: "Intake & Corrigenda",
    href: "/workspace/intake",
    phaseBadge: "Phase 1",
    section: "workspace",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "daily-health",
    label: "Daily Health Report",
    href: "/workspace/daily-health",
    phaseBadge: "Phase 1",
    section: "workspace",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "qualification",
    label: "Qualify & Clarifications",
    href: "/workspace/qualification",
    phaseBadge: "Phase 2",
    section: "workspace",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "bid-workspace",
    label: "Bid Workspace & ZIP",
    href: "/workspace/bid-prep",
    phaseBadge: "Phase 3",
    section: "workspace",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "partner-portal",
    label: "Partner Portal",
    href: "/workspace/partner-portal",
    phaseBadge: "Phase 3",
    section: "workspace",
    roles: ["admin", "leadership", "bid_manager", "bid_executive", "product_presales", "si_partner"],
  },
  {
    id: "pricing-desk",
    label: "Pricing Desk",
    href: "/workspace/pricing",
    phaseBadge: "Phase 3",
    section: "workspace",
    // Strictly Leadership and Finance ONLY
    roles: ["leadership", "finance"],
  },
  {
    id: "catalogue-vault",
    label: "Catalogue & Vault",
    href: "/workspace/catalogue-vault",
    phaseBadge: "Phase 2",
    section: "catalog_rules",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "rules-rejections",
    label: "Rules & Rejections",
    href: "/workspace/rules-rejections",
    phaseBadge: "Phase 2",
    section: "catalog_rules",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "rivals",
    label: "Rivals & Results",
    href: "/workspace/rivals",
    phaseBadge: "Phase 4",
    section: "intelligence",
    roles: ALL_INTERNAL_ROLES,
  },
  {
    id: "post-award",
    label: "Post-Award & EMD",
    href: "/workspace/post-award",
    phaseBadge: "Phase 4",
    section: "intelligence",
    roles: ["admin", "leadership", "bid_manager", "bid_executive", "finance"],
  },
  {
    id: "leadership",
    label: "Leadership Dashboard",
    href: "/workspace/leadership",
    phaseBadge: "Phase 4",
    section: "intelligence",
    roles: ["admin", "leadership"],
  },
  {
    id: "admin",
    label: "Admin, Sources & AI",
    href: "/admin",
    phaseBadge: "Live",
    section: "admin",
    roles: ["admin", "leadership", "bid_manager"],
  },
];

/** Return true only for internal YURAPC staff (never SI Partners). */
export function isInternalRole(role: UserRole): boolean {
  return ROLE_DEFINITIONS[role].isInternal;
}

/** Strict Pricing Desk gate: only Leadership and Finance can ever view or edit pricing. */
export function canAccessPricingDesk(role: UserRole): boolean {
  return role === "leadership" || role === "finance";
}

/** Only Admin can toggle tender sources or AI/OCR routing configurations. */
export function canManageSourcesAndAi(role: UserRole): boolean {
  return role === "admin";
}

/** Audit log is viewable by Admin, Leadership, and Bid Manager. */
export function canViewAuditLog(role: UserRole): boolean {
  return role === "admin" || role === "leadership" || role === "bid_manager";
}

/** Filter navigation items strictly according to the user's role. */
export function getNavigationItemsForRole(role: UserRole): NavItem[] {
  return NAVIGATION_ITEMS.filter((item) => item.roles.includes(role));
}
