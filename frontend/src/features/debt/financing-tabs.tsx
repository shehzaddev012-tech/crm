"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

/** Loans and Loan requests, the two lists under Financing. */
export function FinancingTabs() {
  const path = usePathname();
  const onRequests = path.startsWith("/loans/requests");
  const tabs = [
    { href: "/loans/requests", label: "Loan requests", active: onRequests },
    { href: "/loans", label: "Loans", active: !onRequests },
  ];
  return (
    <nav className="-mb-px mt-4 flex gap-6 border-b border-line" aria-label="Financing">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={cn("border-b-2 pb-2.5 text-[15px] font-medium", t.active ? "border-accent text-accent" : "border-transparent text-ink-2 hover:text-ink")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
