"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  Clock,
  Command,
  FileCheck2,
  FolderKanban,
  Handshake,
  Home,
  IndianRupee,
  Inbox,
  LayoutDashboard,
  Menu,
  Moon,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Trophy,
  UserCheck,
  X,
} from "lucide-react";
import {
  getNavigationItemsForRole,
  ROLE_DEFINITIONS,
  type NavItem,
  type UserRole,
} from "@/lib/roles";
import { formatIstDateTime } from "@/lib/formatters";
import type { SupabaseConnectionStatus } from "@/lib/supabase/config";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface LiveUserInfo {
  email: string;
  fullName: string;
  role: UserRole;
  devDirectAccess: boolean;
}

interface RolePreviewContextValue {
  role: UserRole;
  setRole: (role: UserRole) => void;
  supabaseStatus: SupabaseConnectionStatus;
  liveUser: LiveUserInfo | null;
  refreshLiveUser: () => void;
}

const RolePreviewContext = createContext<RolePreviewContextValue | null>(null);

export function useBidCommandShell() {
  const ctx = useContext(RolePreviewContext);
  if (!ctx) {
    throw new Error("useBidCommandShell must be used inside AppShell");
  }
  return ctx;
}

const NAV_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  home: Home,
  tenders: FolderKanban,
  intake: Inbox,
  "daily-health": AlertTriangle,
  qualification: ShieldCheck,
  "bid-workspace": FileCheck2,
  "partner-portal": Handshake,
  "pricing-desk": IndianRupee,
  "catalogue-vault": Building2,
  "rules-rejections": ShieldAlert,
  rivals: Trophy,
  "post-award": CheckCircle2,
  leadership: LayoutDashboard,
  admin: Settings,
};

const QUICK_SEARCH_CATALOGUE = [
  { label: "YD100 Desktop (Tower / SFF / Tiny — Intel & AMD)", href: "/workspace/catalogue-vault", tag: "Make in India: Yes" },
  { label: "YA100 All-in-One PC", href: "/workspace/catalogue-vault", tag: "Make in India: Yes" },
  { label: "YW100 Workstation", href: "/workspace/catalogue-vault", tag: "Make in India: Yes" },
  { label: "YM100 Monitor", href: "/workspace/catalogue-vault", tag: "Make in India: Yes" },
  { label: "YT100 Tablet", href: "/workspace/catalogue-vault", tag: "Make in India: No" },
  { label: "CSV / PDF / Email Tender Intake", href: "/workspace/intake", tag: "Step 1.2 Live" },
  { label: "Source Plug-ins & Legal Gate", href: "/admin", tag: "Admin" },
  { label: "Free AI & OCR Failover Relay", href: "/admin", tag: "₹0 Free Mode" },
];

function subscribeStorage(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener("bidcommand-pref-change", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener("bidcommand-pref-change", onStoreChange);
  };
}

function subscribeIstClock(onStoreChange: () => void) {
  const timer = window.setInterval(onStoreChange, 30_000);
  const immediate = window.setTimeout(onStoreChange, 0);
  return () => {
    window.clearInterval(timer);
    window.clearTimeout(immediate);
  };
}

export function AppShell({
  children,
  supabaseStatus,
}: {
  children: React.ReactNode;
  supabaseStatus: SupabaseConnectionStatus;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeResultIdx, setActiveResultIdx] = useState(0);
  const [liveUser, setLiveUser] = useState<LiveUserInfo | null>(null);
  const [alertCount, setAlertCount] = useState<number>(0);
  const [liveSearchTenders, setLiveSearchTenders] = useState<
    Array<{ label: string; href: string; tag: string }>
  >([]);
  const [liveSearchRivals, setLiveSearchRivals] = useState<
    Array<{ label: string; href: string; tag: string }>
  >([]);

  const previewRole = useSyncExternalStore<UserRole>(
    subscribeStorage,
    () => {
      const saved = window.localStorage.getItem("bidcommand_preview_role") as UserRole | null;
      return saved && saved in ROLE_DEFINITIONS ? saved : "admin";
    },
    () => "admin"
  );

  const theme = useSyncExternalStore<"light" | "dark">(
    subscribeStorage,
    () => {
      const saved = window.localStorage.getItem("bidcommand_theme");
      return saved === "dark" ? "dark" : "light";
    },
    () => "light"
  );

  const istNow = useSyncExternalStore<string>(
    subscribeIstClock,
    () => formatIstDateTime(new Date()),
    () => "Asia/Kolkata (IST)"
  );

  const refreshLiveUser = useCallback(() => {
    if (!supabaseStatus.configured) return;
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.authenticated) {
          setLiveUser({
            email: data.email,
            fullName: data.fullName,
            role: data.role as UserRole,
            devDirectAccess: Boolean(data.devDirectAccess),
          });
        } else {
          setLiveUser(null);
        }
      })
      .catch(() => {
        // Keep preview fallback if offline
      });
  }, [supabaseStatus.configured]);

  useEffect(() => {
    refreshLiveUser();
  }, [refreshLiveUser]);

  useEffect(() => {
    if (!liveUser || liveUser.role === "si_partner") return;
    fetch("/api/alerts")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (typeof data?.unacknowledgedCount === "number") {
          setAlertCount(data.unacknowledgedCount);
        }
      })
      .catch(() => {});
  }, [liveUser, pathname]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setCommandOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    window.localStorage.setItem("bidcommand_theme", next);
    window.dispatchEvent(new Event("bidcommand-pref-change"));
  };

  const setRole = (nextRole: UserRole) => {
    window.localStorage.setItem("bidcommand_preview_role", nextRole);
    document.cookie = `bidcommand_preview_role=${encodeURIComponent(
      nextRole
    )}; path=/; SameSite=Lax`;
    window.dispatchEvent(new Event("bidcommand-pref-change"));
    if (liveUser?.devDirectAccess) {
      refreshLiveUser();
    }
  };

  const role: UserRole =
    liveUser && !liveUser.devDirectAccess ? liveUser.role : previewRole;
  const navItems = useMemo(() => getNavigationItemsForRole(role), [role]);

  useEffect(() => {
    if (!commandOpen || role === "si_partner") return;
    fetch("/api/tenders")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!Array.isArray(data?.tenders)) return;
        setLiveSearchTenders(
          data.tenders.slice(0, 30).map((t: Record<string, unknown>) => ({
            label: `${String(t.bid_number ?? "")} — ${String(t.title ?? "")}`,
            href: t.id ? `/workspace/qualification?tenderId=${t.id}` : "/workspace/tenders",
            tag: `${String(t.portal_name ?? "")} • ${String(t.stage ?? "New")}`,
          }))
        );
      })
      .catch(() => {});
    fetch("/api/rivals")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const brandEntries = Array.isArray(data.brandInsights)
          ? data.brandInsights.slice(0, 12).map((b: Record<string, unknown>) => ({
              label: `OEM Brand: ${String(b.brandName ?? "")}`,
              href: "/workspace/rivals",
              tag: `${String(b.winRateDisplay ?? "")} wins`,
            }))
          : [];
        const buyerEntries = Array.isArray(data.buyerInsights)
          ? data.buyerInsights.slice(0, 12).map((b: Record<string, unknown>) => ({
              label: `Buyer: ${String(b.buyerName ?? "")} (${String(b.stateCode ?? "IN")})`,
              href: "/workspace/rivals",
              tag: `${String(b.distinctTenders ?? 0)} bid(s)`,
            }))
          : [];
        setLiveSearchRivals([...brandEntries, ...buyerEntries]);
      })
      .catch(() => {});
  }, [commandOpen, role]);

  const filteredSearchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const navMatches = navItems.map((item) => ({
      label: item.label,
      href: item.href,
      tag: item.phaseBadge,
    }));
    const combined = [
      ...navMatches,
      ...(role === "si_partner"
        ? []
        : [...liveSearchTenders, ...liveSearchRivals, ...QUICK_SEARCH_CATALOGUE]),
    ];
    if (!q) return combined.slice(0, 10);
    return combined
      .filter(
        (entry) =>
          entry.label.toLowerCase().includes(q) || entry.tag.toLowerCase().includes(q)
      )
      .slice(0, 15);
  }, [navItems, role, searchQuery, liveSearchTenders, liveSearchRivals]);

  const groupedSections: Array<{ key: NavItem["section"]; title: string }> = [
    { key: "workspace", title: "Bid Operations" },
    { key: "catalog_rules", title: "Products & Rules" },
    { key: "intelligence", title: "Rivals & Finance" },
    { key: "admin", title: "Governance" },
  ];

  const renderSidebarLinks = () => (
    <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
      {groupedSections.map((section) => {
        const items = navItems.filter((item) => item.section === section.key);
        if (items.length === 0) return null;
        return (
          <div key={section.key} className="flex flex-col gap-1">
            <p className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              {section.title}
            </p>
            {items.map((item) => {
              const Icon = NAV_ICONS[item.id] ?? Home;
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              const badgeLabel = item.id === "intake" ? "Live" : item.phaseBadge;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "group flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-all duration-150",
                    isActive
                      ? "bg-gradient-to-r from-[#1d4ed8] to-[#2563eb] text-white shadow-xs"
                      : "text-[var(--text-primary)] hover:bg-[var(--bg-muted)]/80"
                  )}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0 transition-transform duration-150 group-hover:scale-105",
                        isActive ? "text-white" : "text-[var(--text-secondary)] group-hover:text-[var(--brand-blue)]"
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                      isActive
                        ? "bg-white/20 text-white"
                        : badgeLabel === "Live"
                        ? "bg-[var(--status-go-bg)] text-[var(--status-go)]"
                        : "bg-[var(--bg-muted)] text-[var(--text-secondary)]"
                    )}
                  >
                    {badgeLabel}
                  </span>
                </Link>
              );
            })}
          </div>
        );
      })}
    </div>
  );

  return (
    <RolePreviewContext.Provider
      value={{ role, setRole, supabaseStatus, liveUser, refreshLiveUser }}
    >
      <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {/* Desktop Left Navigation */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 lg:sticky lg:top-0 lg:flex lg:h-screen">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
            <Link href="/" className="group flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[#e5a910] bg-[#0f172a] text-sm font-extrabold tracking-tight shadow-xs transition-transform duration-200 group-hover:scale-105">
                <span className="text-[#4c8df6]">Y</span>
                <span className="text-[#f5c518]">P</span>
              </div>
              <div>
                <p className="text-sm font-bold leading-tight tracking-tight">BidCommand</p>
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  YURAPC • Mumbai
                </p>
              </div>
            </Link>
          </div>
          {renderSidebarLinks()}
          <div className="border-t border-[var(--border-subtle)] p-3 text-xs text-[var(--text-secondary)]">
            <p className="font-semibold text-[var(--text-primary)]">Zero Portal Automation</p>
            <p className="mt-0.5 leading-relaxed">
              Manual sign-in &amp; DSC submission by authorised staff only.
            </p>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/50"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-10 flex w-72 flex-col bg-[var(--bg-surface)] shadow-xl">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
                <span className="font-bold">BidCommand • YURAPC</span>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation menu"
                  className="rounded-lg p-1.5 hover:bg-[var(--bg-muted)]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {renderSidebarLinks()}
            </aside>
          </div>
        )}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-4 py-2.5 backdrop-blur-md">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-lg border border-[var(--border-subtle)] p-2 hover:bg-[var(--bg-muted)] lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setCommandOpen(true)}
                className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-sm text-[var(--text-secondary)] hover:border-[var(--brand-blue)]"
              >
                <Search className="h-4 w-4" />
                <span className="hidden sm:inline">Search screens, models, sources...</span>
                <span className="sm:hidden">Search</span>
                <kbd className="hidden items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] sm:inline-flex">
                  <Command className="h-2.5 w-2.5" />K
                </kbd>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="neutral" title="All dates displayed in Indian Standard Time">
                <span className="pulse-live-dot h-2 w-2 rounded-full bg-[var(--status-go)]" />
                <Clock className="h-3.5 w-3.5" />
                <span className="tabular-nums">{istNow}</span>
              </Badge>

              {supabaseStatus.configured ? (
                <Badge variant="go">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Supabase Connected</span>
                </Badge>
              ) : (
                <Badge variant="fix">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Local Workspace Mode</span>
                </Badge>
              )}

              {liveUser && !liveUser.devDirectAccess ? (
                <Link href="/login">
                  <Badge variant="brand">
                    <UserCheck className="h-3.5 w-3.5" />
                    <span>
                      {liveUser.email} ({ROLE_DEFINITIONS[liveUser.role].label})
                    </span>
                  </Badge>
                </Link>
              ) : (
                <>
                  {liveUser?.devDirectAccess && (
                    <Badge variant="gold" title="Temporary local direct access (email login skipped locally)">
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Direct Access: {liveUser.email}</span>
                    </Badge>
                  )}
                  <label className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs">
                    <span className="text-[var(--text-secondary)]">Role Preview:</span>
                    <select
                      aria-label="Preview role"
                      value={previewRole}
                      onChange={(e) => setRole(e.target.value as UserRole)}
                      className="bg-transparent font-semibold text-[var(--text-primary)] focus:outline-none"
                    >
                      {Object.values(ROLE_DEFINITIONS).map((def) => (
                        <option key={def.key} value={def.key}>
                          {def.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}

              {role !== "si_partner" && (
                <Link
                  href="/workspace/daily-health"
                  aria-label="Open alerts and daily health report"
                  className="relative rounded-lg border border-[var(--border-subtle)] p-2 hover:bg-[var(--bg-muted)]"
                >
                  <Bell className="h-4 w-4" />
                  {alertCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--status-nogo)] px-1 text-[10px] font-bold text-white">
                      {alertCount}
                    </span>
                  )}
                </Link>
              )}

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
                className="rounded-lg border border-[var(--border-subtle)] p-2 hover:bg-[var(--bg-muted)]"
              >
                {theme === "light" ? (
                  <Moon className="h-4 w-4" />
                ) : (
                  <Sun className="h-4 w-4 text-[#f5c518]" />
                )}
              </button>

              <Link
                href="/login"
                className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--bg-muted)]"
              >
                {liveUser ? "Account" : "Sign In"}
              </Link>
            </div>
          </header>

          <main key={pathname} className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 animate-surface-in">
            {children}
          </main>
        </div>
      </div>

      {commandOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-4 pt-20 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Command Search"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCommandOpen(false);
          }}
        >
          <div className="animate-dialog-in w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-elevated)]">
            <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
              <Search className="h-4 w-4 text-[var(--text-secondary)]" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setActiveResultIdx(0);
                }}
                onKeyDown={(e) => {
                  if (filteredSearchResults.length === 0) return;
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveResultIdx((i) => (i + 1) % filteredSearchResults.length);
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveResultIdx((i) =>
                      (i - 1 + filteredSearchResults.length) % filteredSearchResults.length
                    );
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const picked = filteredSearchResults[activeResultIdx] ?? filteredSearchResults[0];
                    if (picked) {
                      setCommandOpen(false);
                      setSearchQuery("");
                      router.push(picked.href);
                    }
                  }
                }}
                placeholder="Jump to screen, tender, buyer, OEM brand, or YURAPC model..."
                className="w-full bg-transparent text-sm focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setCommandOpen(false)}
                className="rounded p-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
              >
                Esc
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {filteredSearchResults.length === 0 ? (
                <p className="p-4 text-center text-sm text-[var(--text-secondary)]">
                  No matching screens, buyers, or products for your current role.
                </p>
              ) : (
                filteredSearchResults.map((entry, idx) => (
                  <Link
                    key={`${entry.href}-${idx}`}
                    href={entry.href}
                    onMouseEnter={() => setActiveResultIdx(idx)}
                    onClick={() => {
                      setCommandOpen(false);
                      setSearchQuery("");
                    }}
                    className={cn(
                      "flex items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors",
                      idx === activeResultIdx
                        ? "bg-[var(--brand-blue)]/12 text-[var(--text-primary)]"
                        : "hover:bg-[var(--bg-muted)]"
                    )}
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <Sparkles className="h-3.5 w-3.5 text-[var(--brand-blue)]" />
                      {entry.label}
                    </span>
                    <Badge variant="neutral">{entry.tag}</Badge>
                  </Link>
                ))
              )}
            </div>
            <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-1.5 text-[11px] text-[var(--text-secondary)]">
              <span>↑↓ Navigate • Enter Open • Esc Close</span>
              <span>Role: {ROLE_DEFINITIONS[role].label}</span>
            </div>
          </div>
        </div>
      )}
    </RolePreviewContext.Provider>
  );
}
