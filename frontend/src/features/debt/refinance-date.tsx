import { cn, formatDate, formatNumber } from "@/lib/utils";

import type { LoanListItem } from "./api";

/** Maturity date with the months left, highlighted once refinancing is due. */
export function RefinanceDate({ loan }: { loan: Pick<LoanListItem, "maturity_on" | "months_to_maturity" | "in_refi_window"> }) {
  if (!loan.maturity_on) return <span className="text-ink-3">—</span>;
  const m = loan.months_to_maturity;
  const tone = m !== null && m <= 6 ? "font-medium text-negative" : loan.in_refi_window ? "font-medium text-caution" : "text-ink-3";
  return (
    <div className="whitespace-nowrap">
      <p className="text-ink">{formatDate(loan.maturity_on)}</p>
      <p className={cn("text-xs", tone)}>
        {m === null ? "" : m < 0 ? "Matured" : `${formatNumber(m)} months left`}
        {loan.in_refi_window && m !== null && m >= 0 ? " · time to refinance" : ""}
      </p>
    </div>
  );
}
