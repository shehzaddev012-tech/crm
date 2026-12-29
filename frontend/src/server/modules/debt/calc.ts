/** Pure debt math (no I/O). All rates are annual percentages (6.5 = 6.5%). Dates are "YYYY-MM-DD" strings. */
import { monthsBetween, pyRound, todayStr } from "../../common/calc";

/** Level monthly payment (principal + interest). */
export function payment(principal: number, annualRatePct: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0.0;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / months;
  return (principal * r) / (1 - (1 + r) ** -months);
}

const get = (loan: any, key: string): any => (loan == null ? undefined : loan[key]);

export function ioActive(loan: any, on: string): boolean {
  const io = get(loan, "io_months") || 0;
  const orig = get(loan, "originated_on");
  if (!io || !orig) return false;
  return monthsBetween(orig, on) < io;
}

export function remainingAmortMonths(loan: any, on: string): number | null {
  const amort = get(loan, "amortization_months");
  if (!amort) return null;
  const orig = get(loan, "originated_on");
  const io = get(loan, "io_months") || 0;
  const elapsed = orig ? Math.max(0, monthsBetween(orig, on) - io) : 0;
  return Math.max(12, amort - elapsed);
}

export function monthlyDebtService(loan: any, on?: string | null): number {
  const d = on || todayStr();
  const bal = Number(get(loan, "current_balance") || 0);
  const rate = Number(get(loan, "rate") || 0);
  if (bal <= 0) return 0.0;
  if (ioActive(loan, d) || !get(loan, "amortization_months")) return (bal * rate) / 100 / 12;
  return payment(bal, rate, remainingAmortMonths(loan, d) || 360);
}

export function annualDebtService(loan: any, on?: string | null): number {
  return pyRound(monthlyDebtService(loan, on) * 12, 2);
}

