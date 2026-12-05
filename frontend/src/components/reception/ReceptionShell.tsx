"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  ListOrdered,
  CalendarDays,
  UserPlus,
  Users,
  MessageSquare,
  BellRing,
  Stethoscope,
  Tag,
  BarChart3,
  Clock,
  HelpCircle,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Bell,
  Lock,
  MessageCircle,
  ChevronDown,
  Menu,
  X,
  Check,
  type LucideIcon,
} from "lucide-react";
import { useBranchContext } from "@/context/BranchContext";
import WhatsAppConnectModal from "@/components/reception/WhatsAppConnectModal";

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  badgeKey?: "live_queue" | "appointments" | "whatsapp_inbox" | "follow_ups" | "doctors";
  badgeStyle?: string;
  lockedTag?: string;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "OPERATIONS",
    items: [
      { label: "Dashboard", href: "/reception", icon: LayoutDashboard },
      {
        label: "Live Queue",
        href: "/reception/live-queue",
        icon: ListOrdered,
        badgeKey: "live_queue",
        badgeStyle: "bg-gt-badge-amber text-gt-badge-amber-ink",
      },
      {
        label: "Appointments",
        href: "/reception/appointments",
        icon: CalendarDays,
        badgeKey: "appointments",
        badgeStyle: "bg-gt-badge-blue text-white",
      },
      { label: "Walk-ins & Check-in", href: "/reception/walk-ins", icon: UserPlus },
    ],
  },
  {
    title: "PATIENTS AND CHAT",
    items: [
      { label: "Patients", href: "/reception/patients", icon: Users },
      {
        label: "WhatsApp Inbox",
        href: "/reception/inbox",
        icon: MessageSquare,
        badgeKey: "whatsapp_inbox",
        badgeStyle: "bg-gt-badge-red text-white",
      },
      {
        label: "Follow-ups",
        href: "/reception/follow-ups",
        icon: BellRing,
        badgeKey: "follow_ups",
        badgeStyle: "bg-gt-badge-amber text-gt-badge-amber-ink",
      },
    ],
  },
  {
    title: "CLINIC",
    items: [
      { label: "Doctors & Availability", href: "/reception/doctors", icon: Stethoscope, badgeKey: "doctors" },
      { label: "Services & Fees", href: "/reception/services", icon: Tag },
    ],
  },
  {
    title: "INSIGHTS",
    items: [
      { label: "Reports", href: "/reception/reports", icon: BarChart3, lockedTag: "Biz" },
    ],
  },
  {
    title: "SYSTEM",
    items: [
      { label: "Activity Log", href: "/reception/activity-log", icon: Clock },
      { label: "Help & Support", href: "/reception/help", icon: HelpCircle },
      { label: "Settings", href: "/reception/settings", icon: Settings },
    ],
  },
];

function formatBadge(n: number | undefined): string | null {
  if (!n || n <= 0) return null;
  return n > 99 ? "99+" : String(n);
}

function getInitials(name?: string | null): string {
  if (!name) return "FD";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function ReceptionShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    tenantId,
    context,
    summary,
    sseConnected,
    globalSearch,
    setGlobalSearch,
    setBranch,
    refreshAll,
  } = useBranchContext();

  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);
  const [switcherOpen, setSwitcherOpen] = useState<boolean>(false);
  const [waModalOpen, setWaModalOpen] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Respect saved collapse preference & compact desktop (1024-1279px) default
  useEffect(() => {
    try {
      const saved = localStorage.getItem("gt_reception_sidebar_collapsed");
      if (saved === "true") {
        setCollapsed(true);
      } else if (saved === null && window.innerWidth >= 1024 && window.innerWidth < 1280) {
        setCollapsed(true);
      }
    } catch {
      // ignore storage failure
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("gt_reception_sidebar_collapsed", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Global keyboard shortcuts: Ctrl+K focuses search, Alt+B opens switcher in multi-branch mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.altKey && e.key.toLowerCase() === "b" && context?.features.multi_branch_ui) {
        e.preventDefault();
        setSwitcherOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSwitcherOpen(false);
        setMobileOpen(false);
        setWaModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [context?.features.multi_branch_ui]);

  const branch = context?.active_branch;
  const tenantName = context?.tenant?.name || "Loading clinic...";
  const staffName = context?.staff_user?.full_name || "Front Desk";
  const staffRole = context?.staff_user?.role || "RECEPTIONIST";
  const conn = branch?.connection;
  const isWhatsAppConnected = conn?.status === "CONNECTED";
  const multiBranchEnabled = Boolean(context?.features?.multi_branch_ui);
  const alertsCount = summary?.needs_attention?.length || 0;
  const pausedCount = summary?.sidebar_badges?.whatsapp_inbox || 0;

  const pageTitle =
    pathname === "/reception/live-queue"
      ? "Live Queue Board"
      : pathname === "/reception/appointments"
      ? "Appointments"
      : pathname === "/reception/walk-ins"
      ? "Walk-ins & Check-in"
      : pathname === "/reception/patients"
      ? "Patients Directory"
      : pathname === "/reception/inbox"
      ? "WhatsApp Inbox"
      : pathname === "/reception/follow-ups"
      ? "Follow-ups"
      : pathname === "/reception/doctors"
      ? "Doctors and Availability"
      : "Reception Desk Console";

  const sidebarContent = (isMobileDrawer: boolean) => {
    const isIconOnly = collapsed && !isMobileDrawer;
    return (
      <div className="flex flex-col h-full bg-gt-sidebar text-gt-sidebar-text border-r border-gt-sidebar-line select-none">
        {/* Top Brand + Branch Context Pill */}
        <div className="flex-1 overflow-y-auto flex flex-col">
          <div className="p-4 border-b border-gt-sidebar-line">
            <div className={`flex items-center ${isIconOnly ? "justify-center" : "justify-between gap-2"}`}>
              <Link href="/reception" className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-gt-primary text-white flex items-center justify-center font-bold text-sm shrink-0 border border-gt-sidebar-accent/40">
                  GT
                </div>
                {!isIconOnly && (
                  <div className="flex flex-col min-w-0">
                    <span className="text-[14px] font-semibold text-white truncate leading-tight">
                      GlimsTech AI
                    </span>
                    <span className="text-[11px] font-medium text-gt-sidebar-muted truncate leading-tight">
                      {tenantName}
                    </span>
                  </div>
                )}
              </Link>
              {isMobileDrawer && (
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="p-1.5 rounded-lg text-gt-sidebar-muted hover:text-white hover:bg-gt-sidebar-active"
                  aria-label="Close navigation menu"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Branch Badge / Conditional Switcher (DM-05: switcher dropdown hidden when 1 branch) */}
            {!isIconOnly && branch && (
              <div className="mt-3 relative">
                {multiBranchEnabled ? (
                  <button
                    type="button"
                    onClick={() => setSwitcherOpen((v) => !v)}
                    aria-expanded={switcherOpen}
                    aria-haspopup="listbox"
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#072c2b] hover:bg-gt-sidebar-active transition-colors border border-gt-sidebar-line text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: branch.color_hex || "#34D399" }}
                      />
                      <span className="text-[12px] text-white font-medium truncate">
                        {branch.name}
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gt-sidebar text-gt-sidebar-accent border border-gt-sidebar-line">
                        {branch.code}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] font-semibold text-gt-branch-1">
                        {branch.is_open ? "Open" : "Closed"}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-gt-sidebar-muted" />
                    </div>
                  </button>
                ) : (
                  <div className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#072c2b] border border-gt-sidebar-line">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: branch.color_hex || "#34D399" }}
                      />
                      <span className="text-[12px] text-white font-medium truncate">
                        {branch.name}
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gt-sidebar text-gt-sidebar-accent border border-gt-sidebar-line">
                        {branch.code}
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold text-gt-branch-1">
                      {branch.is_open ? "Open" : "Closed"}
                    </span>
                  </div>
                )}

                {multiBranchEnabled && switcherOpen && (
                  <div
                    role="listbox"
                    className="absolute left-0 right-0 top-full mt-1.5 bg-gt-surface text-gt-ink rounded-gt-card shadow-gt-modal border border-gt-line p-2 z-50 space-y-1"
                  >
                    {(context?.allowed_branches || []).map((b) => {
                      const active = b.id === branch.id;
                      return (
                        <button
                          key={b.id || b.slug}
                          type="button"
                          onClick={() => {
                            setBranch(b.id);
                            setSwitcherOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-gt-input text-left text-[12px] transition-colors ${
                            active ? "bg-gt-primary-50 text-gt-primary font-semibold" : "hover:bg-gt-surface-low"
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: b.color_hex || "#34D399" }}
                            />
                            <span className="truncate">{b.name}</span>
                            <span className="text-[10px] font-mono font-bold px-1 rounded bg-gt-surface-low text-gt-ink border border-gt-line">
                              {b.code}
                            </span>
                          </span>
                          {active && <Check className="w-3.5 h-3.5 text-gt-primary shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 5 Grouped Navigation Sections */}
          <nav className="flex-1 px-2.5 py-3 space-y-4" aria-label="Reception navigation">
            {NAV_GROUPS.map((group) => (
              <div key={group.title} className="space-y-1">
                {!isIconOnly && (
                  <div className="px-2.5 py-1 text-[10.5px] font-bold text-gt-sidebar-muted uppercase tracking-[0.06em]">
                    {group.title}
                  </div>
                )}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive =
                    item.href === "/reception"
                      ? pathname === "/reception"
                      : pathname?.startsWith(item.href);
                  const doctorsAlerts = summary?.sidebar_badges?.doctors_alerts || 0;
                  const doctorsTotal = summary?.sidebar_badges?.doctors_total || 0;
                  const doctorsActive = summary?.sidebar_badges?.doctors_active || 0;
                  const badgeVal =
                    item.badgeKey === "doctors"
                      ? doctorsAlerts > 0
                        ? String(doctorsAlerts)
                        : doctorsTotal > 0
                        ? `${doctorsActive}/${doctorsTotal}`
                        : null
                      : item.badgeKey
                      ? formatBadge(summary?.sidebar_badges?.[item.badgeKey])
                      : null;
                  const resolvedBadgeStyle =
                    item.badgeKey === "doctors"
                      ? doctorsAlerts > 0
                        ? "bg-gt-badge-amber text-gt-badge-amber-ink"
                        : doctorsActive > 0
                        ? "bg-gt-success-bg/20 text-gt-branch-1 border border-gt-sidebar-line"
                        : "bg-gt-sidebar-line/70 text-gt-sidebar-muted"
                      : item.badgeStyle || "bg-gt-badge-amber text-gt-badge-amber-ink";

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={
                        isIconOnly
                          ? item.label
                          : item.badgeKey === "doctors" && doctorsTotal > 0
                          ? `${doctorsActive} active on duty of ${doctorsTotal}${doctorsAlerts > 0 ? ` (${doctorsAlerts} late/on break)` : ""}`
                          : undefined
                      }
                      onClick={() => setMobileOpen(false)}
                      className={`relative flex items-center ${
                        isIconOnly ? "justify-center px-2 py-2.5" : "gap-2.5 px-2.5 py-2"
                      } rounded-lg text-[14px] transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-gt-sidebar-accent ${
                        isActive
                          ? "bg-gt-sidebar-active text-white border-l-4 border-gt-sidebar-accent font-semibold"
                          : "text-gt-sidebar-text hover:bg-gt-sidebar-active/60 hover:text-white"
                      }`}
                    >
                      <Icon className="w-5 h-5 shrink-0" strokeWidth={1.7} />
                      {!isIconOnly && (
                        <span className="flex-1 truncate">{item.label}</span>
                      )}
                      {badgeVal && !isIconOnly && (
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full tabular-nums ${resolvedBadgeStyle}`}
                        >
                          {badgeVal}
                        </span>
                      )}
                      {badgeVal && isIconOnly && (
                        <span
                          className={`absolute top-1 right-1 min-w-[16px] h-4 px-1 text-[9px] font-bold rounded-full flex items-center justify-center tabular-nums ${resolvedBadgeStyle}`}
                        >
                          {badgeVal}
                        </span>
                      )}
                      {item.lockedTag && !isIconOnly && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold uppercase rounded bg-gt-sidebar-line text-gt-sidebar-accent">
                          <Lock className="w-2.5 h-2.5" />
                          {item.lockedTag}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Sidebar Footer: Live WhatsApp + Real AI Status + Staff Card + Collapse */}
        <div className="p-2.5 border-t border-gt-sidebar-line bg-[#072c2b]/70 space-y-2">
          {!isIconOnly ? (
            <>
              <button
                type="button"
                onClick={() => setWaModalOpen(true)}
                title="Manage WhatsApp connection & 8-digit pairing code"
                className="w-full flex items-center justify-between px-2 py-1 rounded-md text-[11px] font-medium text-gt-sidebar-muted hover:text-white hover:bg-gt-sidebar-active transition-colors"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isWhatsAppConnected ? "bg-gt-branch-1" : "bg-gt-badge-amber"
                    }`}
                  />
                  <span className="truncate">
                    WhatsApp {branch?.code || "OPD"}{" "}
                    {conn ? conn.status.toLowerCase() : "unconfigured"}
                  </span>
                </div>
                <span className="text-[10px] text-gt-sidebar-accent underline-offset-2 hover:underline shrink-0">
                  {isWhatsAppConnected ? "Status" : "Pair"}
                </span>
              </button>

              <div className="flex items-center justify-between px-2 py-1.5 bg-gt-sidebar rounded-md border border-gt-sidebar-line text-[12px]">
                <span className="text-gt-sidebar-text">AI Auto-Reply</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums ${
                    pausedCount > 0
                      ? "bg-gt-warn-bg text-gt-warn"
                      : "bg-gt-success-bg/20 text-gt-branch-1"
                  }`}
                >
                  {pausedCount > 0 ? `${pausedCount} paused` : "Active"}
                </span>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center gap-1.5 py-1">
              <button
                type="button"
                onClick={() => setWaModalOpen(true)}
                title={`WhatsApp ${conn?.status || "unconfigured"} — click to pair`}
                className="p-1 rounded hover:bg-gt-sidebar-active"
              >
                <span
                  className={`block w-2 h-2 rounded-full ${
                    isWhatsAppConnected ? "bg-gt-branch-1" : "bg-gt-badge-amber"
                  }`}
                />
              </button>
            </div>
          )}

          <div
            className={`flex items-center ${
              isIconOnly ? "flex-col gap-2" : "justify-between pt-1 px-1"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-full bg-gt-sidebar-active text-white text-[12px] font-bold flex items-center justify-center border border-gt-sidebar-line shrink-0">
                {getInitials(staffName)}
              </div>
              {!isIconOnly && (
                <div className="flex flex-col min-w-0">
                  <span className="text-[12px] text-white font-semibold truncate leading-tight">
                    {staffName}
                  </span>
                  <span className="text-[10.5px] text-gt-sidebar-muted capitalize truncate leading-tight">
                    {staffRole.toLowerCase().replace("_", " ")}
                  </span>
                </div>
              )}
            </div>
            {!isMobileDrawer && (
              <button
                type="button"
                onClick={toggleCollapsed}
                className="text-gt-sidebar-muted hover:text-white transition-colors p-1.5 rounded-lg hover:bg-gt-sidebar-active"
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              >
                {collapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gt-canvas text-gt-ink flex">
      {/* Desktop / Tablet Persistent Left Rail */}
      <aside
        className={`hidden md:block fixed left-0 top-0 bottom-0 z-40 transition-all duration-150 ${
          collapsed ? "w-[72px]" : "w-[250px]"
        }`}
      >
        {sidebarContent(false)}
      </aside>

      {/* Mobile Slide-Over Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-gt-ink/40 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-[250px] max-w-[85vw] h-full z-10 shadow-gt-drawer">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Right Main Column */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-150 ${
          collapsed ? "md:pl-[72px]" : "md:pl-[250px]"
        }`}
      >
        {/* Fixed Top Bar (64px) + Branch Context Bar (38px) */}
        <header className="sticky top-0 z-30 bg-gt-surface border-b border-gt-line">
          <div className="h-16 px-4 sm:px-6 flex items-center justify-between gap-3 border-b border-gt-line">
            {/* Left: Mobile Menu Trigger + Page Title + SSE Pill */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="md:hidden p-2 -ml-1 rounded-gt-input text-gt-muted hover:text-gt-ink hover:bg-gt-surface-low"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-semibold text-gt-ink truncate">
                    {pageTitle}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                      sseConnected
                        ? "bg-gt-success-bg text-gt-success"
                        : "bg-gt-warn-bg text-gt-warn"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        sseConnected ? "bg-gt-success animate-pulse" : "bg-gt-warn"
                      }`}
                    />
                    {sseConnected ? "Live SSE" : "Reconnecting"}
                  </span>
                </div>
                <span className="text-[12px] text-gt-muted truncate">
                  {tenantName}
                </span>
              </div>
            </div>

            {/* Center: Global Search Input (Ctrl+K) */}
            <div className="hidden sm:flex items-center flex-1 max-w-md mx-2">
              <div className="relative w-full">
                <Search className="w-4 h-4 text-gt-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Search patient, phone or token..."
                  className="w-full h-10 pl-9 pr-16 bg-gt-surface-low text-gt-ink text-[14px] rounded-gt-input border border-gt-line focus:outline-none focus:ring-2 focus:ring-gt-focus transition-all"
                />
                {globalSearch ? (
                  <button
                    type="button"
                    onClick={() => setGlobalSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gt-muted hover:text-gt-ink"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : (
                  <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono text-gt-muted bg-gt-surface rounded border border-gt-line">
                    Ctrl K
                  </kbd>
                )}
              </div>
            </div>

            {/* Right: Alerts Bell + Real Staff Badge */}
            <div className="flex items-center gap-3 shrink-0">
              <a
                href="#needs-attention-panel"
                className="relative p-2 text-gt-muted hover:text-gt-ink rounded-gt-input hover:bg-gt-surface-low transition-colors"
                title={
                  alertsCount > 0
                    ? `${alertsCount} items need attention`
                    : "No pending alerts"
                }
              >
                <Bell className="w-5 h-5" strokeWidth={1.7} />
                {alertsCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 bg-gt-badge-red text-white text-[10px] font-bold rounded-full flex items-center justify-center tabular-nums">
                    {alertsCount > 99 ? "99+" : alertsCount}
                  </span>
                )}
              </a>
              <div className="hidden sm:block h-6 w-[1px] bg-gt-line" />
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-gt-primary-50 text-gt-primary border border-gt-primary-100 text-[12px] font-bold flex items-center justify-center">
                  {getInitials(staffName)}
                </div>
                <div className="hidden xl:flex flex-col text-left">
                  <span className="text-[12px] text-gt-ink font-semibold leading-tight">
                    {staffName}
                  </span>
                  <span className="text-[10.5px] text-gt-muted capitalize leading-tight">
                    {staffRole.toLowerCase().replace("_", " ")}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Branch Context Bar (38px) */}
          <div className="min-h-[38px] px-4 sm:px-6 py-1 bg-gt-surface-low flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex items-center gap-2.5 text-gt-ink flex-wrap">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: branch?.color_hex || "#34D399" }}
                />
                <span className="font-bold">{branch?.code || "..."}</span>
                <span className="text-gt-muted">•</span>
                <span className="font-medium">{branch?.name || "Loading branch..."}</span>
              </div>
              {branch && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    branch.is_open
                      ? "bg-gt-success-bg text-gt-success"
                      : "bg-gt-neutral-bg text-gt-neutral"
                  }`}
                >
                  {branch.is_open ? "Open" : branch.status || "Closed"}
                </span>
              )}
              {branch && (
                <span className="text-gt-muted text-[11px] hidden md:inline tabular-nums">
                  Hours: {branch.hours_label} | {branch.timezone}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              {conn ? (
                <button
                  type="button"
                  onClick={() => setWaModalOpen(true)}
                  className="flex items-center gap-1.5 px-2 py-0.5 rounded-md hover:bg-gt-surface transition-colors"
                  title="Inspect WhatsApp status or connect via 8-digit pairing code"
                >
                  <MessageCircle
                    className={`w-3.5 h-3.5 ${
                      isWhatsAppConnected ? "text-gt-success" : "text-gt-danger"
                    }`}
                  />
                  <span className="text-gt-muted text-[11px] tabular-nums hidden sm:inline">
                    WhatsApp {conn.masked_phone}
                  </span>
                  <span
                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      isWhatsAppConnected
                        ? "bg-gt-success-bg text-gt-success"
                        : "bg-gt-danger-bg text-gt-danger"
                    }`}
                  >
                    {conn.status}
                  </span>
                  {!isWhatsAppConnected && (
                    <span className="text-[10.5px] font-semibold text-gt-primary underline underline-offset-2 hidden sm:inline">
                      8-Digit Pair
                    </span>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setWaModalOpen(true)}
                  className="text-[11px] text-gt-warn font-medium hover:underline"
                >
                  WhatsApp channel not linked
                </button>
              )}
              {multiBranchEnabled && (
                <kbd className="hidden lg:inline px-1.5 py-0.5 text-[10px] font-mono text-gt-muted bg-gt-surface rounded border border-gt-line">
                  Alt+B Switch
                </kbd>
              )}
            </div>
          </div>
        </header>

        {/* Main Scroll Workspace */}
        <main className="flex-1 w-full max-w-[1180px] mx-auto px-4 sm:px-6 py-5 pb-20 md:pb-8">
          {children}
        </main>

        {/* Mobile Bottom Navigation Bar (<768px) */}
        <nav
          aria-label="Mobile quick navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-gt-surface border-t border-gt-line flex items-center justify-around h-14 px-2"
        >
          {[
            { label: "Dashboard", href: "/reception", icon: LayoutDashboard },
            { label: "Queue", href: "/reception/live-queue", icon: ListOrdered },
            { label: "Appointments", href: "/reception/appointments", icon: CalendarDays },
            { label: "Inbox", href: "/reception/inbox", icon: MessageSquare },
          ].map((tab) => {
            const Icon = tab.icon;
            const active =
              tab.href === "/reception"
                ? pathname === "/reception"
                : pathname?.startsWith(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`flex flex-col items-center justify-center gap-0.5 px-3 py-1 rounded-lg text-[11px] font-medium ${
                  active ? "text-gt-primary font-semibold" : "text-gt-muted"
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={1.7} />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <WhatsAppConnectModal
        open={waModalOpen}
        onClose={() => setWaModalOpen(false)}
        tenantId={tenantId}
        branchId={branch?.id}
        onStatusChanged={() => {
          refreshAll();
        }}
      />
    </div>
  );
}
