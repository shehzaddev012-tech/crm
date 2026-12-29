import { z } from "zod";

const entityTypePattern = /^[a-z][a-z_]{1,39}$/;

export const linkIn = z.object({
  entity_type: z.string().regex(entityTypePattern),
  entity_id: z.string().uuid(),
});
export type LinkIn = z.infer<typeof linkIn>;

/** Partial update. Unknown keys are rejected (pydantic `extra="forbid"`); only provided keys are applied. */
export const documentUpdate = z
  .object({
    title: z.string().min(1).max(300).nullish(),
    description: z.string().nullish(),
    doc_class: z.string().nullish(),
    is_sensitive: z.boolean().nullish(),
    retention_until: z.string().date().nullish(),
    legal_hold: z.boolean().nullish(),
    tags: z.array(z.string()).nullish(),
  })
  .strict();
export type DocumentUpdate = z.infer<typeof documentUpdate>;

export const textIn = z.object({ text: z.string().max(5_000_000) });

// --- Out models -------------------------------------------------------------------------------

export interface LinkOut {
  id: string;
  document_id: string;
  entity_type: string;
  entity_id: string;
  label: string | null;
  created_at: Date;
}

export interface DocumentRef {
  id: string;
  title: string;
  filename: string;
  version: number;
  created_at: Date;
}
