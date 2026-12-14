import Link from "next/link";

import { dueLabel, present } from "@/lib/dates";
import type { HomeDeal } from "@/lib/home-types";

/** Every active deal, by property, with who owes the next step and when. */
export function DealsTable({ deals, today }: { deals: HomeDeal[]; today: string }) {
  return (
    <div className="wv-table-wrap">
      <table className="wv-deals">
        <thead>
          <tr><th>Property</th><th>Stage</th><th>Next action</th><th>Due</th><th>Deal lead</th></tr>
        </thead>
        <tbody>
          {deals.map((d) => {
            const overdue = d.nextDue && d.nextDue < today;
            return (
              <tr key={d.id}>
                <td>
                  <Link href={`/properties/${d.propertyId}`} className="wv-name-link">{d.propertyName}</Link>
                  <span className="wv-detail-sub">{present([d.propertyCity, d.assetType])}</span>
                </td>
                <td><span className="wv-cell-label">Stage</span><span className="wv-stage">{d.stage}</span></td>
                <td>
                  <span className="wv-cell-label">Next action</span>
                  {d.nextAction ? <Link href={`/deals/${d.id}`} className="wv-text-link">{d.nextAction}</Link> : <span className="wv-soft">No open action</span>}
                  <span className="wv-detail-sub">{present([d.nextAssignee && `Assigned to ${d.nextAssignee}`, d.waitingOn && `Waiting on ${d.waitingOn}`])}</span>
                </td>
                <td>
                  <span className="wv-cell-label">Due</span>
                  <span className={`wv-due ${d.nextDue === today ? "is-today" : overdue ? "is-overdue" : ""}`}>{dueLabel(d.nextDue, today) || (d.nextAction ? "No date set" : "—")}</span>
                </td>
                <td><span className="wv-cell-label">Deal lead</span>{d.lead ?? "Unassigned"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
