"use client";

import * as D from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { Bell, BookOpen, LogOut, Menu as MenuIcon, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";

import { CommandMenu } from "@/components/layout/command-menu";
import { Logo } from "@/components/layout/logo";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Kbd, Spinner } from "@/components/ui/misc";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ADMIN_ITEMS, SECTIONS, isActivePath, sectionFor, type NavItem } from "@/lib/nav";
import { cn, initials } from "@/lib/utils";

function AlertBell() {
  const { can } = useAuth();
  const { data } = useQuery({
    queryKey: ["alerts", "summary"],
    queryFn: () => api.get<{ open: number; critical: number }>("/alerts/summary"),
    enabled: can("tasks"),
    refetchInterval: 60_000,
    retry: false,
  });
  const count = data?.open ?? 0;
  return (
    <Link href="/tasks" className="relative rounded-md p-2 text-[#d4d0ce] hover:text-white" aria-label="Tasks and alerts">
      <Bell className="size-[18px]" />
      {count > 0 && (
        <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white tabular">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

function AccountMenu() {
  const { user, can, signOut } = useAuth();
  const admin = ADMIN_ITEMS.filter((i) => !i.module || can(i.module));
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          aria-label="Account"
          title={user?.full_name}
          className="grid size-[34px] place-items-center rounded-full bg-[#34302d] text-[12px] font-semibold text-[#f7eadd] hover:bg-[#443f3b]"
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
    <div className="border-t border-[#27221e] bg-[#1b1916]">
      <nav aria-label={`${label} sections`} className="mx-auto flex w-full max-w-[1512px] gap-1 overflow-x-auto px-3 sm:px-5 lg:px-9 scrollbar-thin">
        {items.map((i) => {
          const active = isActivePath(pathname, i.href, search);
          return (
            <Link
              key={i.href}
              href={i.href}
              aria-current={active ? "page" : undefined}
              className={cn("whitespace-nowrap px-2.5 py-2.5 text-[13px] transition-colors", active ? "font-medium text-white" : "text-[#a8a29e] hover:text-white")}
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
      <div className="flex h-screen items-center justify-center">
        <Spinner />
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
      <header className="sticky top-0 z-40 border-b border-[#27221e] bg-side text-[#fbfbfb]">
        <div className="mx-auto flex h-[60px] w-full max-w-[1512px] items-center gap-5 px-4 sm:px-6 lg:h-[68px] lg:gap-10 lg:px-10">
          <button onClick={() => setNavOpen(true)} className="-ml-2 rounded-md p-2 text-[#d4d0ce] hover:text-white lg:hidden" aria-label="Open menu">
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
                    "flex items-center border-b-[3px] px-0.5 pt-[3px] text-[15px] font-medium transition-colors",
                    active ? "border-brass text-white" : "border-transparent text-[#d4d0ce] hover:text-white",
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
              className="flex h-9 items-center gap-2 rounded-md border border-[#3a3531] px-2.5 text-sm text-[#d4d0ce] hover:border-[#5a544f] hover:text-white sm:w-56"
              aria-label="Search"
            >
              <Search className="size-4 shrink-0" />
              <span className="hidden flex-1 truncate text-left sm:inline">Search</span>
              <Kbd className="hidden border-[#3a3531] bg-transparent text-[#a8a29e] sm:inline-flex">Ctrl K</Kbd>
            </button>
            <Link href="/guide" className="hidden items-center gap-2 px-2 text-sm text-[#f3efeb] hover:text-[#ffaf8d] md:flex">
              <BookOpen className="size-[17px]" /> Guide
            </Link>
            <AlertBell />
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
          <D.Overlay className="fixed inset-0 z-50 bg-black/40 animate-fade-in lg:hidden" />
          <D.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-[min(300px,86vw)] flex-col bg-side text-white focus:outline-none lg:hidden">
            <D.Title className="sr-only">Navigation</D.Title>
            <div className="flex h-[60px] items-center justify-between border-b border-[#27221e] px-4">
              <Logo />
              <button onClick={() => setNavOpen(false)} className="rounded-md p-2 text-[#d4d0ce] hover:text-white" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-2 py-3">
              {tabs.map((s) => (
                <div key={s.key} className="mb-3">
                  <Link
                    href={tabHref(s)}
                    className={cn("block rounded-md px-3 py-2.5 text-[15px] font-medium", current?.key === s.key ? "text-white" : "text-[#d4d0ce]")}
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
                            isActivePath(pathname, i.href) ? "bg-white/10 text-white" : "text-[#a8a29e] hover:text-white",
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
