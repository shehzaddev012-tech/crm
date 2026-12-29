"use client";

import { EntityPicker } from "@/components/data/entity-picker";

interface DocumentLite { id: string; title: string | null; filename: string | null }

/** Document link (documents module); stores only the id. */
export function EntityPickerDocument({ value, onChange }: { value: string | null | undefined; onChange: (id: string | null) => void }) {
  return (
    <EntityPicker<DocumentLite>
      endpoint="/documents"
      value={value}
      onChange={(id) => onChange(id)}
      placeholder="Link a document"
      toOption={(d) => ({ id: d.id, label: d.title || d.filename || "Document" })}
    />
  );
}
