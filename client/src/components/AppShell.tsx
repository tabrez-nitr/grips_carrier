"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileSpreadsheet,
  LogOut,
  Menu,
  Settings,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  loadBackupIntervalMinutes,
  runSilentFolderBackup,
} from "@/lib/backup-folder";
import type { AppSettings, AuthMeResponse } from "@/lib/types";

interface AppShellProps {
  children: React.ReactNode;
  onReady?: (ctx: { user: AuthMeResponse; settings: AppSettings }) => void;
}

const NAV_ITEMS = [
  { href: "/", label: "Register", icon: ClipboardList },
  { href: "/gst-filler/", label: "GST Filler", icon: FileSpreadsheet },
  { href: "/settings/", label: "Settings", icon: Settings },
];

// In-memory cache so switching pages doesn't re-fetch /api/auth/me & /api/settings every time.
// Server-side API routes remain protected; any 401 still redirects to /login/.
let cachedContext: { user: AuthMeResponse; settings: AppSettings } | null = null;

export function updateCachedSettings(settings: AppSettings) {
  if (cachedContext) {
    cachedContext = { ...cachedContext, settings };
  }
}

export function clearAppAuthCache() {
  cachedContext = null;
}

export function AppShell({ children, onReady }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthMeResponse | null>(cachedContext?.user ?? null);
  const [settings, setSettings] = useState<AppSettings | null>(
    cachedContext?.settings ?? null
  );
  const [checking, setChecking] = useState(!cachedContext);
  const [authError, setAuthError] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (cachedContext) {
      onReady?.(cachedContext);
      return;
    }

    let cancelled = false;
    async function checkAuth() {
      try {
        const [me, s] = await Promise.all([api.getMe(), api.getSettings()]);
        if (cancelled) return;
        cachedContext = { user: me, settings: s };
        setUser(me);
        setSettings(s);
        setChecking(false);
        onReady?.({ user: me, settings: s });
      } catch (err) {
        if (cancelled) return;
        cachedContext = null;
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login/");
          return;
        }
        setAuthError(
          err instanceof Error
            ? err.message
            : "Unable to connect to the server. Please try again."
        );
        setChecking(false);
      }
    }
    checkAuth();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Global periodic incremental backup runner (active on Register, GST Filler, Settings, etc.)
  useEffect(() => {
    if (!user) return;
    let timerId: number | null = null;

    function startTimer() {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
      const minutes = loadBackupIntervalMinutes();
      if (minutes <= 0) return;
      timerId = window.setInterval(() => {
        void runSilentFolderBackup().catch(() => {});
      }, minutes * 60 * 1000);
    }

    startTimer();
    window.addEventListener("tr-backup-settings-changed", startTimer);
    return () => {
      if (timerId !== null) window.clearInterval(timerId);
      window.removeEventListener("tr-backup-settings-changed", startTimer);
    };
  }, [user]);

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      clearAppAuthCache();
      setAccountOpen(false);
      router.replace("/login/");
    }
  }

  function isActive(href: string): boolean {
    if (href === "/") {
      return pathname === "/" || pathname.startsWith("/entries");
    }
    return pathname.startsWith(href.replace(/\/$/, ""));
  }

  if (checking) {
    return (
      <div className="min-h-screen bg-[#f8fafc] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4 text-sm text-[#4b5563]">
          <img
            src="/logo.png?v=5"
            alt="Grips Carrier"
            className="w-20 h-20 rounded-2xl object-cover shadow-sm"
          />
          <div className="h-5 w-5 rounded-full border-2 border-[#e5e7eb] border-t-[#f57c1f] animate-spin" />
          <span>Loading Grips Carrier…</span>
        </div>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="max-w-md w-full border border-[#fecaca] bg-[#fef2f2] rounded-lg p-5">
          <h1 className="text-base font-semibold text-[#b91c1c]">Connection error</h1>
          <p className="mt-1 text-sm text-[#7f1d1d]">{authError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 btn-secondary px-4 py-2 text-sm"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!user || !settings) {
    return null;
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] flex flex-col">
      <header className="sticky top-0 z-30 bg-white border-b border-[#e5e7eb]">
        <div className="max-w-[1200px] mx-auto px-3.5 sm:px-6 h-13 sm:h-14 flex items-center justify-between gap-3 sm:gap-4">
          {/* Left: App Brand + Nav */}
          <div className="flex items-center gap-6 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2 text-[#111827] hover:text-[#111827] no-underline shrink-0"
            >
              <img
                src="/logo.png?v=5"
                alt="Grips Carrier"
                className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-cover shadow-xs shrink-0"
              />
              <span className="font-semibold text-sm sm:text-[15px] tracking-tight whitespace-nowrap">
                Grips Carrier
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`relative px-3 py-4 text-sm font-medium no-underline transition-colors ${
                      active
                        ? "text-[#1a1d20]"
                        : "text-[#525866] hover:text-[#1a1d20]"
                    }`}
                  >
                    {item.label}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-3 right-3 h-[2px] bg-[#f57c1f] rounded-t"
                      />
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Right: Account menu + Mobile nav toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setAccountOpen((prev) => !prev)}
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-lg border border-[#e5e7eb] bg-white hover:bg-[#f8fafc] text-xs sm:text-sm text-[#111827] shadow-2xs transition-colors active:scale-[0.98]"
              >
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#fff7ed] border border-[#fed7aa] text-[#f57c1f] text-[11px] font-bold uppercase shrink-0">
                  {user.username.charAt(0)}
                </span>
                <span className="max-w-[100px] truncate font-medium">
                  {user.username}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#6b7280] transition-transform duration-200 ${
                    accountOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {accountOpen && (
                <div
                  role="menu"
                  className="animate-modal-in absolute right-0 mt-2 w-56 bg-white border border-[#e5e7eb] rounded-xl shadow-xl p-1.5 z-50 origin-top-right"
                >
                  <div className="flex items-center gap-2.5 px-2.5 py-2.5 mb-1 rounded-lg bg-[#f8fafc]">
                    <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#f57c1f] text-white text-xs font-bold uppercase shrink-0 shadow-xs">
                      {user.username.charAt(0)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111827] truncate leading-tight">
                        {user.username}
                      </p>
                      <p className="text-[11px] text-[#6b7280] mt-0.5 leading-tight">
                        Signed in
                      </p>
                    </div>
                  </div>

                  <Link
                    href="/settings/"
                    role="menuitem"
                    onClick={() => setAccountOpen(false)}
                    className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium text-[#111827] hover:bg-[#f3f4f6] no-underline transition-colors"
                  >
                    <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-[#f3f4f6] text-[#4b5563]">
                      <Settings className="w-3.5 h-3.5" />
                    </span>
                    <span>Settings</span>
                  </Link>

                  <div className="my-1 border-t border-[#f0f1f3]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleLogout}
                    className="w-full text-left flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium text-[#dc2626] hover:bg-[#fef2f2] transition-colors"
                  >
                    <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-[#fef2f2] text-[#dc2626]">
                      <LogOut className="w-3.5 h-3.5" />
                    </span>
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileNavOpen}
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#e5e7eb] bg-white text-[#111827] hover:bg-[#f8fafc] active:scale-95 transition-all duration-150"
            >
              <span className="relative w-4 h-4 flex items-center justify-center">
                <Menu
                  className={`w-4 h-4 absolute transition-all duration-200 ${
                    mobileNavOpen
                      ? "opacity-0 rotate-90 scale-75"
                      : "opacity-100 rotate-0 scale-100"
                  }`}
                />
                <X
                  className={`w-4 h-4 absolute transition-all duration-200 ${
                    mobileNavOpen
                      ? "opacity-100 rotate-0 scale-100"
                      : "opacity-0 -rotate-90 scale-75"
                  }`}
                />
              </span>
            </button>
          </div>
        </div>

        {/* Mobile navigation dropdown (smooth grid expand/collapse) */}
        <div
          className={`md:hidden grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
            mobileNavOpen
              ? "grid-rows-[1fr] opacity-100"
              : "grid-rows-[0fr] opacity-0 pointer-events-none"
          }`}
        >
          <div className="overflow-hidden">
            <nav
              aria-label="Mobile navigation"
              className={`border-t border-[#e5e7eb] bg-white px-4 py-3 flex flex-col gap-1.5 shadow-sm transition-transform duration-200 ease-out ${
                mobileNavOpen ? "translate-y-0" : "-translate-y-2"
              }`}
            >
              {NAV_ITEMS.map((item) => {
                const active = isActive(item.href);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium no-underline transition-colors active:scale-[0.99] ${
                      active
                        ? "bg-[#fff7ed] text-[#111827] border border-[#fed7aa]"
                        : "text-[#4b5563] border border-transparent hover:bg-[#f8fafc] hover:text-[#111827]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span
                        className={`inline-flex items-center justify-center w-7 h-7 rounded-md ${
                          active
                            ? "bg-[#f57c1f] text-white"
                            : "bg-[#f3f4f6] text-[#6b7280]"
                        }`}
                      >
                        <Icon className="w-4 h-4" strokeWidth={2} />
                      </span>
                      <span>{item.label}</span>
                    </span>
                    <ChevronRight
                      className={`w-4 h-4 ${
                        active ? "text-[#f57c1f]" : "text-[#9ca3af]"
                      }`}
                    />
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      {/* Subtle backdrop when mobile menu is open */}
      {mobileNavOpen && (
        <div
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
          className="md:hidden fixed inset-0 top-14 z-20 bg-black/15 backdrop-blur-[1px] transition-opacity"
        />
      )}

      <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 py-6">
        {children}
      </main>
    </div>
  );
}
