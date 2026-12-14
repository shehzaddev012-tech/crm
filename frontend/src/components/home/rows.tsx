import Link from "next/link";

import { dueLabel, present, shortDate } from "@/lib/dates";
import type { HomeRow } from "@/lib/home-types";

import { Icon, type IconName } from "./icons";

const ICON: Record<string, IconName> = { decision: "offer", call: "call", file: "file", financing: "calendar" };
export const iconFor = (row: HomeRow): IconName => ICON[row.kind] ?? "calendar";

/** Who owes the next step, in plain words. */
export function responsibility(row: HomeRow): string {
  if (row.kind === "financing") return "Financing follow-up";
  if (row.kind === "file") return "Seller owes files";
  if (row.kind === "decision") return "EquitiFy to respond";
  if (row.kind === "call") return "EquitiFy to call";
  return row.waitingOn ? `With ${row.waitingOn}` : "EquitiFy to review";
}

const dealHref = (row: HomeRow) => `/deals/${row.dealId}`;

function dueClass(row: HomeRow, today: string) {
  return row.due === today ? "is-today" : row.due && row.due < today ? "is-overdue" : "";
}

export function PriorityCard({ row, today }: { row: HomeRow; today: string }) {
  const due = dueLabel(row.due, today);
  const timing = row.due === today ? "Due today" : row.due && row.due < today ? due : `Due ${due}`;
  return (
    <section className="wv-feature" aria-labelledby="home-priority-title">
      <div className="wv-feature-body">
        <div className="wv-feature-brow"><span className="wv-signal" />{row.kind === "decision" ? "Priority decision" : "Priority follow-up"}</div>
        <h2 id="home-priority-title">{row.title}</h2>
        <div className="wv-feature-location">{present([row.propertyName, row.propertyCity, row.assignee && `Assigned to ${row.assignee}`])}</div>
        <div className="wv-feature-actions">
          <Link href={dealHref(row)} className="wv-primary">Open deal</Link>
          <span className="wv-feature-due"><Icon name="clock" size={15} />{present([responsibility(row), timing])}</span>
        </div>
      </div>
      <div className="wv-evidence">
        <div className="wv-evidence-label">Next deadline</div>
        <div className="wv-coverage">{dueLabel(row.due, today) || "Unscheduled"}</div>
        <div className="wv-evidence-rule" />
        <dl className="wv-facts">
          <div><dt>Stage</dt><dd>{row.stage}</dd></div>
          <div><dt>Responsible</dt><dd>{row.assignee ?? "Unassigned"}</dd></div>
        </dl>
      </div>
    </section>
  );
}

export function QueueRow({ row, today }: { row: HomeRow; today: string }) {
  return (
    <Link href={dealHref(row)} className="wv-queue-row">
      <span className="wv-row-icon"><Icon name={iconFor(row)} /></span>
      <span className="wv-row-main">
        <b>{row.title}</b>
        <small>{present([row.propertyName, row.stage, row.assignee, responsibility(row)])}</small>
      </span>
      <span className={`wv-due ${dueClass(row, today)}`}>{dueLabel(row.due, today)}</span>
      <Icon name="chevron" size={15} />
    </Link>
  );
}

export function DateRow({ row, today }: { row: HomeRow; today: string }) {
  const due = row.due!;
  return (
    <Link href={dealHref(row)} className="wv-date-row">
      <time dateTime={due}>
        <span>{shortDate(due, { month: "short" })}</span>
        <b>{shortDate(due, { day: "2-digit" })}</b>
        {due.slice(0, 4) !== today.slice(0, 4) && <span>{due.slice(0, 4)}</span>}
      </time>
      <span className="wv-row-main">
        <b>{row.title}</b>
        <small>{present([row.propertyName, row.stage, row.assignee])}</small>
      </span>
      <Icon name="chevron" size={14} />
    </Link>
  );
}
