"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Params } from "@/lib/api";

export const LOAN_STATUSES = ["requested", "quoted", "approved", "active", "paid_off", "defeased", "refinanced", "default"] as const;
export const LOAN_TYPES = ["senior", "mezzanine", "bridge", "construction", "cmbs", "agency", "bank", "life_company", "seller_financing", "other"] as const;
export const RATE_TYPES = ["fixed", "floating"] as const;
export const RECOURSE_TYPES = ["non_recourse", "partial", "full"] as const;
export const PREPAYMENT_TYPES = ["none", "open", "lockout", "yield_maintenance", "defeasance", "step_down"] as const;

export interface Guarantor {
  kind: "person" | "organization";
  person_id: string | null;
  organization_id: string | null;
  name: string | null;
  guaranty_type: "payment" | "carveout" | "completion" | "environmental" | "other";
  limit_amount: number | null;
}

export interface Prepayment {
  type: (typeof PREPAYMENT_TYPES)[number];
  lockout_end: string | null;
  open_from: string | null;
  step_down: { until: string; pct: number }[];
  ym_floor_pct: number | null;
  treasury_rate: number | null;
  defeasance_fee: number | null;
  notes: string | null;
}

export interface LoanListItem {
  id: string;
  name: string | null;
  loan_number: string | null;
  label: string;
  property_id: string | null;
  property_label: string | null;
  asset_id: string | null;
  lender_name: string | null;
  loan_type: string;
  current_balance: number | null;
  rate: number | null;
  rate_type: string;
  maturity_on: string | null;
  months_to_maturity: number | null;
  in_refi_window: boolean;
  cap_expires_on: string | null;
  status: string;
  covenant_state: string;
  updated_at: string;
}

export interface Collateral {
  id: string;
  property_id: string;
  property_label: string | null;
  allocated_amount: number | null;
  release_price: number | null;
  is_primary: boolean;
}

export interface Loan {
  id: string;
  name: string | null;
  loan_number: string | null;
  property_id: string | null;
  asset_id: string | null;
  lender_organization_id: string | null;
  lender_name: string | null;
  loan_type: string;
  original_balance: number | null;
  current_balance: number | null;
  originated_on: string | null;
  maturity_on: string | null;
  extension_options: Record<string, unknown>[];
  rate_type: "fixed" | "floating";
  rate: number | null;
  index_name: string | null;
  spread: number | null;
  rate_floor: number | null;
  amortization_months: number | null;
  io_months: number | null;
  recourse: "non_recourse" | "partial" | "full";
  recourse_notes: string | null;
  guarantors: Guarantor[];
  prepayment: Prepayment;
  cap_strike: number | null;
  cap_provider: string | null;
  cap_expires_on: string | null;
  swap_rate: number | null;
  swap_expires_on: string | null;
  status: string;
  owner_id: string | null;
  notes: string | null;
  label: string;
  property_label: string | null;
  lender_label: string | null;
  owner_name: string | null;
  covenant_state: string;
  annual_debt_service: number | null;
  months_to_maturity: number | null;
  refi_window_opens_on: string | null;
  in_refi_window: boolean;
  collateral: Collateral[];
  reserve_balance: number;
  created_at: string;
  updated_at: string;
}

export type LoanInput = Partial<Omit<Loan, "id" | "label" | "property_label" | "lender_label" | "owner_name" | "covenant_state" | "annual_debt_service" | "months_to_maturity" | "refi_window_opens_on" | "in_refi_window" | "collateral" | "reserve_balance" | "created_at" | "updated_at" | "prepayment" | "guarantors">> & {
  prepayment?: Partial<Prepayment>;
  guarantors?: Partial<Guarantor>[];
  effective_on?: string | null;
  change_note?: string | null;
};

export interface LoanFacets {
  status: Record<string, number>;
  rate_type: Record<string, number>;
  loan_type: Record<string, number>;
  covenant_state: Record<string, number>;
  lender_name: Record<string, number>;
}

export function loanTitle(l: { label?: string | null; name?: string | null; lender_name?: string | null }) {
  return l.label || l.name || l.lender_name || "Loan";
}

/* ------------------------------------------------------------------ queries */

export function useLoan(id: string) {
  return useQuery({ queryKey: ["loans", id], queryFn: () => api.get<Loan>(`/loans/${id}`) });
}

export function useLoansByProperty(propertyId: string) {
  return useQuery({ queryKey: ["loans", "by-property", propertyId], queryFn: () => api.get<LoanListItem[]>(`/loans/by-property/${propertyId}`) });
}

export function useLoanFacets(params: Params) {
  return useQuery({ queryKey: ["loans", "facets", params], queryFn: () => api.get<LoanFacets>("/loans/facets", params), placeholderData: (p) => p });
}

/* ------------------------------------------------------------------ mutations */

function useInvalidate() {
  const qc = useQueryClient();
  return (loanId?: string) => {
    qc.invalidateQueries({ queryKey: ["loans"] });
    qc.invalidateQueries({ queryKey: ["assets"] });
    if (loanId) qc.invalidateQueries({ queryKey: ["timeline", "loan", loanId] });
  };
}

export function useSaveLoan(id?: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (data: LoanInput) => (id ? api.patch<Loan>(`/loans/${id}`, data) : api.post<Loan>("/loans", data)),
    onSuccess: (l) => invalidate(l.id),
  });
}

export function useDeleteLoan() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (id: string) => api.delete(`/loans/${id}`), onSuccess: () => invalidate() });
}

