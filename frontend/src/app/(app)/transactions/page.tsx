"use client";

import { List } from "lucide-react";
import { useMemo, useState } from "react";

import { EmptyState, ListCard, PageHeader } from "@/components/data/page";
import { StatusBadge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";

import TRANSACTIONS from "@/features/forms/transactions.json";

interface Transaction {
  id: string | number;
  title: string;
  address: string;
  city: string;
  type: string;
  created: string;
  status: string;
}

const STATUSES = [
  { value: "", label: "Non-Closed" },
  { value: "active", label: "Active" },
  { value: "ready_to_verify", label: "Ready to Verify" },
  { value: "verified", label: "Verified" },
  { value: "closed", label: "Closed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "expired", label: "Expired" },
  { value: "all", label: "All Statuses" },
];

const COLUMNS = ["ID", "Title", "Address", "City", "Transaction Type", "Created", "Status"];

export default function TransactionsPage() {
  const [status, setStatus] = useState("");

  const rows = useMemo(
    () =>
      (TRANSACTIONS as Transaction[]).filter((t) =>
        status === "all" ? true : status ? t.status === status : !["closed", "cancelled", "expired"].includes(t.status),
      ),
    [status],
  );

  return (
    <div className="space-y-5">
      <PageHeader title="My Transactions" />
      <ListCard
        toolbar={<Select value={status} onChange={(e) => setStatus(e.target.value)} options={STATUSES} className="w-full sm:w-56" />}
      >
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-ink-3">
            <tr>
              {COLUMNS.map((c) => (
                <th key={c} className="px-4 py-2.5 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5">{t.id}</td>
                <td className="px-4 py-2.5 font-medium text-ink">{t.title}</td>
                <td className="px-4 py-2.5">{t.address}</td>
                <td className="px-4 py-2.5">{t.city}</td>
                <td className="px-4 py-2.5">{t.type}</td>
                <td className="px-4 py-2.5">{t.created}</td>
                <td className="px-4 py-2.5">
                  <StatusBadge status={t.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <EmptyState icon={<List />} title="No transactions" />}
      </ListCard>
    </div>
  );
}
