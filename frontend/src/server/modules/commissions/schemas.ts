import { z } from "zod";

const uuid = z.string().uuid();
const date = z.string().date();

const side = z.enum(["listing", "buyer", "tenant", "landlord", "dual", "other"]);

// Python dumps unset optionals as null; keep stored participant/deduction JSON the same shape.
export const participant = z
  .object({
    agent_id: uuid,
    share_pct: z.number().gt(0).max(100).default(100),
    override_agent_pct: z.number().min(0).max(100).nullish(), // per-deal override of the plan
  })
  .transform((v) => ({ agent_id: v.agent_id, share_pct: v.share_pct, override_agent_pct: v.override_agent_pct ?? null }));

export const deduction = z
  .object({
    label: z.string().min(1).max(120),
    amount: z.number().min(0),
    agent_id: uuid.nullish(), // null -> charged to the primary agent
  })
  .transform((v) => ({ label: v.label, amount: v.amount, agent_id: v.agent_id ?? null }));

export const commissionCreate = z.object({
  title: z.string().max(255).nullish(),
  agent_id: uuid.nullish(),
  property_id: uuid.nullish(),
  property_type: z.string().nullish(),
  source: z.string().nullish(),
  side: side.nullish(),
  deal_volume: z.number().min(0).nullish(),
  gross: z.number().min(0),
  probability: z.number().min(0).max(100).nullish(),
  expected_close_on: date.nullish(),
  expected_on: date.nullish(),
  split_plan_id: uuid.nullish(),
  participants: z.array(participant).default([]),
  referral_party: z.string().max(200).nullish(),
  referral_pct: z.number().min(0).max(100).nullish(),
  referral_amount: z.number().min(0).nullish(),
  deductions: z.array(deduction).default([]),
  notes: z.string().nullish(),
});
export type CommissionCreate = z.infer<typeof commissionCreate>;
