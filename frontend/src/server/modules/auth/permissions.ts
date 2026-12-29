/** Permission catalogue and default role profiles (spec module 1). */

export const ACTIONS = ["view", "create", "edit", "approve", "export", "delete", "view_sensitive"];

export const MODULES: Record<string, string> = {
  users: "Users & Access",
  audit: "Audit Log",
  properties: "Properties",
  contacts: "People & Organizations",
  buybox: "Buy Box",
  pipeline: "Acquisition Pipeline",
  outreach: "Outreach & Follow-up",
  compliance: "Communication Compliance",
  tasks: "Tasks & Alerts",
  dashboard: "Dashboards",
  documents: "Documents & AI",
  offers: "Offers & LOIs",
  contracts: "Contracts & Due Diligence",
  closing: "Closing & Handoff",
  debt: "Debt & Capital Stack",
  commissions: "Commissions",
  platform: "Google connection (Mail & Drive)",
};

const ALL = ["view", "create", "edit", "approve", "export", "delete", "view_sensitive"];
const RW = ["view", "create", "edit"];
const RO = ["view"];

export interface RoleSpec {
  key: string;
  name: string;
  description: string;
  permissions: Record<string, string[]>;
  approval_limits: Record<string, number | null>;
}

export const DEFAULT_ROLES: RoleSpec[] = [
  {
    key: "admin",
    name: "Executive / Admin",
    description: "Full access including administration, approvals and audit.",
    permissions: { "*": ["*"] },
    approval_limits: { offer: null },
  },
  {
    key: "acquisitions_manager",
    name: "Acquisitions Manager",
    description: "Owns the acquisition pipeline, approvals within limits.",
    permissions: {
      properties: ALL, contacts: ALL, buybox: [...RW, "approve"], pipeline: ALL, outreach: ALL, compliance: RO,
      tasks: ALL, dashboard: RO, audit: RO, documents: RW, offers: [...RW, "approve"], contracts: [...RW, "approve"],
      closing: [...RW, "approve"], debt: RO,
    },
    approval_limits: { offer: 25_000_000 },
  },
];

export function allows(permissions: Record<string, string[]>, module: string, action: string): boolean {
  if ((permissions["*"] ?? []).includes("*")) return true;
  const granted = permissions[module] ?? [];
  return granted.includes("*") || granted.includes(action);
}

/** Service credential scopes look like `properties:view`. */
export function scopesToPermissions(scopes: string[]): Record<string, string[]> {
  const perms: Record<string, string[]> = {};
  for (const scope of scopes ?? []) {
    const i = scope.indexOf(":");
    const module = i === -1 ? scope : scope.slice(0, i);
    const action = i === -1 ? "" : scope.slice(i + 1);
    if (module && action) (perms[module] ??= []).push(action);
  }
  return perms;
}
