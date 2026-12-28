"use client";

import { Download, Eye, FileText, Search } from "lucide-react";
import { useMemo, useState } from "react";

import { EmptyState, ListCard, PageHeader } from "@/components/data/page";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";

import FORMS from "@/features/forms/forms.json";

const GROUPS = Array.from(new Set(FORMS.map((f) => f.group))).sort();

export default function FormLibraryPage() {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return FORMS.filter((f) => (!group || f.group === group) && (!needle || f.name.toLowerCase().includes(needle)));
  }, [q, group]);

  return (
    <div className="space-y-5">
      <PageHeader title="Form Library" description={`${rows.length} forms found`} />
      <ListCard
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Input leading={<Search />} placeholder="Search forms" value={q} onChange={(e) => setQ(e.target.value)} className="w-full sm:w-72" />
            <Select
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              placeholder="All Forms"
              options={[...GROUPS.map((g) => ({ value: g, label: g }))]}
              className="w-full sm:w-56"
            />
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState icon={<FileText />} title="No forms match" />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-ink-3">
              <tr>
                <th className="px-4 py-2.5 font-medium">Form Name</th>
                <th className="px-4 py-2.5 font-medium">Group</th>
                <th className="px-4 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => {
                const isPdf = f.file.endsWith(".pdf");
                return (
                  <tr key={f.file} className="border-b border-line last:border-0 hover:bg-black/[0.02]">
                    <td className="px-4 py-2.5 font-medium text-ink">
                      {f.name} {!isPdf && <Badge tone="amber">Word Document</Badge>}
                    </td>
                    <td className="px-4 py-2.5 text-ink-3">{f.group}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex justify-end gap-1.5">
                        {isPdf && (
                          <a href={f.file} target="_blank" rel="noreferrer" title="Preview" className="rounded-md border border-line p-1.5 text-ink-3 hover:text-ink">
                            <Eye className="size-4" />
                          </a>
                        )}
                        <a href={f.file} download title="Download" className="rounded-md border border-line p-1.5 text-ink-3 hover:text-ink">
                          <Download className="size-4" />
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </ListCard>
    </div>
  );
}
