"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { ContextBar } from "@/components/context-bar";
import { dueLabel, matches, searchTerm, shortDate } from "@/lib/dates";
import type { HomeData, HomeDeal, HomeRow, Scope } from "@/lib/home-types";

import { DealsTable } from "./deals-table";
import { DateRow, PriorityCard, QueueRow, responsibility } from "./rows";

const SESSION_ENDED = "Your session ended. Sign in again.";

async function fetchHome(scope: Scope): Promise<HomeData> {
  const res = await fetch(`/api/home?scope=${scope}`, { cache: "no-store" });
  if (res.status === 401) throw new Error(SESSION_ENDED);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail ?? "Home could not be loaded");
  }
  return res.json();
}

function Header({ today }: { today?: string }) {
  return (
    <header className="wv-header">
      <div className="wv-kicker"><span />{today ? shortDate(today, { month: "long", day: "numeric", year: "numeric" }) : "Today"}</div>
      <h1>Home</h1>
    </header>
  );
}

function Empty({ title, detail, onClear }: { title: string; detail: string; onClear?: () => void }) {
  return (
    <div className="wv-empty">
      <strong>{title}</strong>
      <p>{detail}</p>
      {onClear && <button type="button" className="wv-clear" onClick={onClear}>Clear search</button>}
    </div>
  );
}

export function HomeView({ canViewTeam }: { canViewTeam: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const scope: Scope = canViewTeam && params.get("scope") === "team" ? "team" : "mine";
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);

  // Wait for a short pause in typing before filtering.
  useEffect(() => {
    const t = setTimeout(() => setQuery(searchTerm(input)), 120);
    return () => clearTimeout(t);
  }, [input]);

  // Press "/" anywhere on Home to jump to search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !el.isContentEditable) {
        e.preventDefault();
        searchBox.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const setScope = (next: Scope) => router.replace(next === "team" ? `${path}?scope=team` : path, { scroll: false });
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["home", scope], queryFn: () => fetchHome(scope) });

  // The session cookie expired or was removed: go back to the login page.
  const sessionEnded = error instanceof Error && error.message === SESSION_ENDED;
  useEffect(() => {
    if (sessionEnded) router.replace("/login");
  }, [sessionEnded, router]);

  const today = data?.today ?? "";
  const visible = useMemo(() => {
    if (!data) return null;
    const keep = (r: HomeRow) =>
      matches(query, r.title, r.propertyName, r.propertyCity, r.assetType, r.stage, r.assignee, r.waitingOn, responsibility(r), r.due, r.due && shortDate(r.due), dueLabel(r.due, data.today));
    const keepDeal = (d: HomeDeal) =>
      matches(query, d.propertyName, d.propertyCity, d.assetType, d.stage, d.lead, d.waitingOn, d.nextAction, d.nextAssignee, d.nextDue, d.nextDue && shortDate(d.nextDue), dueLabel(d.nextDue, data.today));
    return { attention: data.attention.filter(keep), upcoming: data.upcoming.filter(keep), deals: data.deals.filter(keepDeal) };
  }, [data, query]);

  const clear = () => {
    setInput("");
    setQuery("");
  };

  let body;
  if (isLoading) {
    body = (
      <div aria-busy="true" aria-label="Loading Home">
        <div className="wv-skeleton" style={{ height: 210 }} />
        <div className="wv-skeleton" style={{ height: 150, marginTop: 32 }} />
      </div>
    );
  } else if (error || !data || !visible) {
    body = (
      <div className="wv-error" role="alert">
        {error instanceof Error ? error.message : "Home could not be loaded"}
        <button type="button" className="wv-clear" onClick={() => void refetch()}>Try again</button>
      </div>
    );
  } else if (!visible.attention.length && !visible.upcoming.length && !visible.deals.length) {
    body = query ? (
      <Empty title="No matching work" detail="Try a property, person, or date." onClear={clear} />
    ) : (
      <Empty title="No active deals or upcoming dates" detail={scope === "mine" ? "Deals you lead and tasks assigned to you appear here." : "Active deals and their scheduled tasks appear here."} />
    );
  } else {
    const [first, ...rest] = visible.attention;
    body = (
      <>
        {first ? <PriorityCard row={first} today={today} /> : <p className="wv-quiet">{query ? "No matching tasks need attention today." : "No tasks need attention today."}</p>}
        <div className={`wv-home-grid${rest.length ? "" : " wv-dates-only"}`}>
          {rest.length > 0 && (
            <section className="wv-section">
              <div className="wv-section-head"><h2>Also needs attention</h2><span className="wv-count">{rest.length}</span></div>
              {rest.map((r) => <QueueRow key={r.id} row={r} today={today} />)}
            </section>
          )}
          <section className="wv-section">
            <div className="wv-section-head"><h2>Upcoming dates</h2><span className="wv-count">{visible.upcoming.length}</span></div>
            {visible.upcoming.length ? visible.upcoming.map((r) => <DateRow key={r.id} row={r} today={today} />) : <Empty title="No upcoming dates" detail={query ? "Try another search." : "There are no scheduled dates in this view."} />}
          </section>
        </div>
        <section className="wv-section wv-deals-section" aria-labelledby="home-deals-title">
          <div className="wv-section-head"><h2 id="home-deals-title">Active deals</h2><span className="wv-count">{visible.deals.length}</span></div>
          {visible.deals.length ? <DealsTable deals={visible.deals} today={today} /> : <Empty title="No active deals" detail={query ? "Try another search." : "There are no active deals in this view."} />}
        </section>
      </>
    );
  }

  return (
    <>
      <ContextBar location="Home">
        <label className="find">
          <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg>
          <input ref={searchBox} type="search" placeholder="Search Home" aria-label="Search Home" autoComplete="off" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Escape" && clear()} />
          <kbd>/</kbd>
        </label>
        <div className="scope" role="group" aria-label="View scope">
          <button type="button" aria-pressed={scope === "mine"} onClick={() => setScope("mine")}>My work</button>
          {canViewTeam && <button type="button" aria-pressed={scope === "team"} onClick={() => setScope("team")}>Team</button>}
        </div>
      </ContextBar>
      <main id="main" tabIndex={-1} className="wv-workspace" aria-busy={isFetching}>
        <Header today={data?.today} />
        {body}
      </main>
    </>
  );
}
