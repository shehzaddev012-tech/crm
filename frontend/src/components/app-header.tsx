"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/deals", label: "Deals" },
  { href: "/contacts", label: "Contacts" },
  { href: "/closed", label: "Closed properties" },
];

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export function AppHeader({ user }: { user: { name: string; email: string } }) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  };

  return (
    <header className="appbar">
      <div className="top-wrap">
        <Link className="wordmark" href="/" aria-label="EquitiFy Assets CRM Home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/media/equitify-assets.svg" width={185} height={30} alt="EquitiFy Assets" />
        </Link>
        <nav className="main-nav" aria-label="Workspace">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={active(n.href) ? "active" : undefined} aria-current={active(n.href) ? "page" : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="utility">
          <Link href="/guide" className={`guide-link${path.startsWith("/guide") ? " active" : ""}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 4h7l2 2h7v14h-7l-2-2H4zM12 6v12" /></svg>
            Demo guide
          </Link>
          <div className="account" ref={box}>
            <button type="button" className="avatar" aria-label={`Account menu for ${user.name}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {initials(user.name)}
            </button>
            {open && (
              <div className="account-menu" role="menu">
                <p><b>{user.name}</b>{user.email}</p>
                <button type="button" role="menuitem" onClick={signOut}>Sign out</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
