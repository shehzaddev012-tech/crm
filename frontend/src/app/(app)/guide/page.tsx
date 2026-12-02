"use client";

import Link from "next/link";

const WALKS = [
  {
    title: "Decide on an offer",
    body: "Open a deal, then Overview. Compare our offer with the owner's price, record the decision, and the reminder clears from Home. The decision stays in the deal's history.",
    href: "/pipeline",
    cta: "Open Deals",
  },
  {
    title: "Work the checklist",
    body: "Open a deal, then Checklist. Pick the lease type (ground lease or triple net) to load the right items, or paste rows from the workbook tab. Add the tenant contact and the last six months of rent and the coverage fills in.",
    href: "/pipeline",
    cta: "Open a deal checklist",
  },
  {
    title: "Prepare a letter of intent",
    body: "On an active deal choose Create LOI, confirm the buyer, price and terms, then download it as a Word file or merge it into your own Word template.",
    href: "/offers",
    cta: "Open Offers & LOIs",
  },
  {
    title: "Log an owner call",
    body: "Open the deal's Activity tab, log what the owner said and set the next step. It shows up on Home when it is due.",
    href: "/interactions",
    cta: "Open Email & calls",
  },
];

const AREAS = [
  ["Home", "What needs attention today, who owns it and when it is due."],
  ["Deals", "Active acquisitions, plus Properties, Offers, Checklists, Financing and Commissions."],
  ["Contacts", "People and companies, each tied to their properties and deals. Lenders have their own list."],
  ["Closed properties", "Each closing with its terms, documents and email history. A closed property can be reopened."],
];

export default function GuidePage() {
  return (
    <div>
      <p className="flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-ink-2">
        <span className="h-0.5 w-6 bg-accent" /> Help
      </p>
      <h1 className="mt-3 text-[48px] font-semibold leading-none tracking-[-0.03em] text-ink sm:text-[64px]">How it works</h1>
      <p className="mt-4 max-w-2xl text-[15px] text-ink-2">Four everyday jobs, start to finish. Each one changes the same deals you see on Home.</p>

      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px]">
        <ol className="divide-y divide-line border-y border-line">
          {WALKS.map((w, i) => (
            <li key={w.title} className="flex gap-5 py-6">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-semibold text-accent-ink">{i + 1}</span>
              <div>
                <h2 className="text-xl font-semibold text-ink">{w.title}</h2>
                <p className="mt-1.5 max-w-xl text-[15px] leading-relaxed text-ink-2">{w.body}</p>
                <Link href={w.href} className="mt-3 inline-block text-sm font-semibold text-accent hover:underline">
                  {w.cta} &rarr;
                </Link>
              </div>
            </li>
          ))}
        </ol>

        <aside>
          <h2 className="text-xl font-semibold text-ink">Inside the workspace</h2>
          <dl className="mt-3 divide-y divide-line border-y border-line">
            {AREAS.map(([name, text]) => (
              <div key={name} className="py-3.5">
                <dt className="text-[15px] font-semibold text-ink">{name}</dt>
                <dd className="mt-0.5 text-sm text-ink-2">{text}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-sm text-ink-3">
            Emails and files are filed by hand for now: log them under Email &amp; calls, or import an .eml file from a property&apos;s Documents. Automatic Gmail and Drive filing needs an authorized connection.
          </p>
        </aside>
      </div>
    </div>
  );
}
