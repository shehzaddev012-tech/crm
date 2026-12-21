import { z } from "zod";

const strs = (max: number) => z.array(z.string().trim().min(1).max(max)).max(200);
const money = z.number().min(0).nullable();
const pct = z.number().min(0).max(100).nullable();

const fields = {
  name: z.string().trim().min(1).max(200),
  person_id: z.string().uuid().nullable(),
  organization_id: z.string().uuid().nullable(),
  is_active: z.boolean(),
  states: strs(40),
  cities: strs(120),
  counties: strs(120),
  property_types: strs(40),
  min_price: money,
  max_price: money,
  min_cap_rate: pct,
  max_cap_rate: pct,
  min_building_sf: money,
  max_building_sf: money,
  tenant_credit: z.array(z.enum(["investment_grade", "national", "regional", "local"])),
  lease_types: z.array(z.enum(["absolute_nnn", "nnn", "ground_lease", "modified_gross", "gross"])),
  min_lease_years: z.number().min(0).max(99).nullable(),
  min_occupancy_pct: z.number().int().min(0).max(100).nullable(),
  tenant_notes: z.string().nullable(),
  notes: z.string().nullable(),
};

const ranges = (v: Partial<Record<string, unknown>>) =>
  [["min_price", "max_price"], ["min_cap_rate", "max_cap_rate"], ["min_building_sf", "max_building_sf"]].every(
    ([a, b]) => v[a] == null || v[b] == null || Number(v[a]) <= Number(v[b]),
  );

export const buyBoxCreate = z
  .object(fields)
  .partial()
  .required({ name: true })
  .refine((v) => !!(v.person_id || v.organization_id), { message: "A buy box belongs to a buyer: choose a person or a company" })
  .refine(ranges, { message: "A minimum is above its maximum" });
export type BuyBoxCreate = z.infer<typeof buyBoxCreate>;

export const buyBoxUpdate = z.object(fields).partial().strict().refine(ranges, { message: "A minimum is above its maximum" });
export type BuyBoxUpdate = z.infer<typeof buyBoxUpdate>;
