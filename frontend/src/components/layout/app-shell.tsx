"use client";

import * as D from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, LogOut, Menu as MenuIcon, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";

import { CommandMenu } from "@/components/layout/command-menu";
import { Logo } from "@/components/layout/logo";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Kbd } from "@/components/ui/misc";
import { FolderAnimation } from "@/features/auth/folder-animation";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ADMIN_ITEMS, SECTIONS, isActivePath, sectionFor, type NavItem } from "@/lib/nav";
import { cn, initials } from "@/lib/utils";

function AccountMenu() {
  const { user, can, signOut } = useAuth();
  const admin = ADMIN_ITEMS.filter((i) => !i.module || can(i.module));
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          aria-label="Account"
          title={user?.full_name}
          className="grid size-[34px] place-items-center rounded-full bg-gradient-to-br from-[rgb(59_130_246)] to-accent-ink text-[12px] font-semibold text-white shadow-[0_0_0_1px_rgb(255_255_255/0.15),0_4px_12px_-4px_rgb(37_99_235/0.6)] transition-[filter] hover:brightness-110"
        >
          {initials(user?.full_name)}
        </button>
      </MenuTrigger>
      <MenuContent align="end" width={220}>
        <MenuLabel>{user?.email}</MenuLabel>
        {admin.map((i) => (
          <Link key={i.href} href={i.href}>
            <MenuItem icon={<i.icon />}>{i.label}</MenuItem>
          </Link>
        ))}
        {admin.length > 0 && <MenuSeparator />}
        <MenuItem icon={<LogOut />} onSelect={() => void signOut()}>
          Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function SubNav({ label, items, pathname }: { label: string; items: NavItem[]; pathname: string }) {
  const search = useSearchParams().toString();
  return (
    <div className="border-t border-white/[0.06] bg-white/[0.02]">
      <nav aria-label={`${label} sections`} className="mx-auto flex w-full max-w-[1512px] gap-1 overflow-x-auto px-3 sm:px-5 lg:px-9 scrollbar-thin">
        {items.map((i) => {
          const active = isActivePath(pathname, i.href, search);
          return (
            <Link
              key={i.href}
              href={i.href}
              aria-current={active ? "page" : undefined}
              className={cn("my-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] transition-colors", active ? "bg-white/10 font-medium text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]" : "text-slate-400 hover:bg-white/[0.05] hover:text-white")}
            >
              {i.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, can } = useAuth();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => setMounted(true), []);
  useEffect(() => setNavOpen(false), [pathname]);

  if (!mounted || loading || !user) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-1" aria-busy="true" aria-label="Loading">
        <FolderAnimation className="h-[130px] w-[160px]" />
        <p className="text-sm text-ink-3 motion-safe:animate-pulse">Loading your workspace…</p>
      </div>
    );
  }

  const tabs = SECTIONS.filter((s) => !s.module || can(s.module));
  const current = sectionFor(pathname);
  const subItems = (current?.items ?? []).filter((i) => !i.module || can(i.module));
  // The Home tab always links to Home; other tabs open the first screen the person may see.
  const tabHref = (s: (typeof SECTIONS)[number]) => s.items.find((i) => !i.module || can(i.module))?.href ?? s.href;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-side bg-[radial-gradient(900px_200px_at_85%_-60%,rgb(37_99_235/0.28),transparent),radial-gradient(600px_160px_at_10%_-80%,rgb(96_165_250/0.12),transparent)] text-white shadow-[0_8px_24px_-16px_rgb(7_12_24/0.6)]">
        <div className="mx-auto flex h-[60px] w-full max-w-[1512px] items-center gap-5 px-4 sm:px-6 lg:h-[68px] lg:gap-10 lg:px-10">
          <button onClick={() => setNavOpen(true)} className="-ml-2 rounded-md p-2 text-slate-300 hover:text-white lg:hidden" aria-label="Open menu">
            <MenuIcon className="size-5" />
          </button>
          <Link href="/" aria-label="EquitiFy Assets home" className="shrink-0">
            <Logo />
          </Link>
          <nav aria-label="Workspace" className="hidden h-full items-stretch gap-7 lg:flex">
            {tabs.map((s) => {
              const active = current?.key === s.key;
              return (
                <Link
                  key={s.key}
                  href={tabHref(s)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center border-b-[3px] px-0.5 pt-[3px] text-[15px] font-medium transition-colors duration-200",
                    active ? "border-brass text-white" : "border-transparent text-slate-300 hover:text-white",
                  )}
                >
                  {s.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <button
              onClick={() => setSearchOpen(true)}
              className="flex h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-sm text-slate-300 transition-colors hover:border-white/20 hover:bg-white/[0.06] hover:text-white sm:w-56"
              aria-label="Search"
            >
              <Search className="size-4 shrink-0" />
              <span className="hidden flex-1 truncate text-left sm:inline">Search</span>
              <Kbd className="hidden border-white/10 bg-transparent text-slate-400 sm:inline-flex">Ctrl K</Kbd>
            </button>
            <Link href="/guide" className="hidden items-center gap-2 px-2 text-sm text-slate-200 transition-colors hover:text-[rgb(147_197_253)] md:flex">
              <BookOpen className="size-[17px]" /> Guide
            </Link>
            <AccountMenu />
          </div>
        </div>
        {subItems.length > 1 && (
          <Suspense fallback={null}>
            <SubNav label={current?.label ?? ""} items={subItems} pathname={pathname} />
          </Suspense>
        )}
      </header>

      <D.Root open={navOpen} onOpenChange={setNavOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-50 bg-navy/50 backdrop-blur-[2px] animate-fade-in lg:hidden" />
          <D.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-[min(300px,86vw)] flex-col bg-side bg-[radial-gradient(500px_300px_at_0%_0%,rgb(37_99_235/0.22),transparent)] text-white animate-slide-in focus:outline-none lg:hidden">
            <D.Title className="sr-only">Navigation</D.Title>
            <div className="flex h-[60px] items-center justify-between border-b border-white/[0.06] px-4">
              <Logo />
              <button onClick={() => setNavOpen(false)} className="rounded-md p-2 text-slate-300 hover:text-white" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-2 py-3">
              {tabs.map((s) => (
                <div key={s.key} className="mb-3">
                  <Link
                    href={tabHref(s)}
                    className={cn("block rounded-md px-3 py-2.5 text-[15px] font-medium transition-colors", current?.key === s.key ? "bg-white/[0.06] text-white" : "text-slate-300 hover:text-white")}
                  >
                    {s.label}
                  </Link>
                  {s.items.length > 1 &&
                    s.items
                      .filter((i) => !i.module || can(i.module))
                      .map((i) => (
                        <Link
                          key={i.href}
                          href={i.href}
                          className={cn(
                            "block rounded-md py-2 pl-6 pr-3 text-sm",
                            isActivePath(pathname, i.href) ? "bg-white/10 text-white" : "text-slate-400 hover:text-white",
                          )}
                        >
                          {i.label}
                        </Link>
                      ))}
                </div>
              ))}
            </nav>
          </D.Content>
        </D.Portal>
      </D.Root>

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <div className="mx-auto max-w-[1512px]">{children}</div>
      </main>
      <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
