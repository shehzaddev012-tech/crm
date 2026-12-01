import {
  Activity,
  BookUser,
  Building2,
  CalendarClock,
  CheckSquare,
  ClipboardCheck,
  FileSignature,
  FileText,
  GitBranch,
  Home,
  KeyRound,
  Landmark,
  Percent,
  Plug,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Permission module required to see this entry. */
  module?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    label: "Today",
    items: [
      { label: "Home", href: "/", icon: Home, module: "dashboard" },
      { label: "Tasks", href: "/tasks", icon: CheckSquare, module: "tasks" },
      { label: "Key dates", href: "/critical-dates", icon: CalendarClock, module: "contracts" },
    ],
  },
  {
    label: "Properties & deals",
    items: [
      { label: "Properties", href: "/properties", icon: Building2, module: "properties" },
      { label: "Deals", href: "/pipeline", icon: GitBranch, module: "pipeline" },
      { label: "Offers & LOIs", href: "/offers", icon: FileSignature, module: "offers" },
      { label: "Checklists", href: "/contracts", icon: ClipboardCheck, module: "contracts" },
      { label: "Financing", href: "/loans", icon: Landmark, module: "debt" },
      { label: "Commissions", href: "/commissions", icon: Percent, module: "commissions" },
      { label: "Closed properties", href: "/closings", icon: KeyRound, module: "closing" },
    ],
  },
  {
    label: "People & files",
    items: [
      { label: "Contacts", href: "/people", icon: BookUser, module: "contacts" },
      { label: "Companies", href: "/organizations", icon: Users, module: "contacts" },
      { label: "Email & calls", href: "/interactions", icon: Activity, module: "outreach" },
      { label: "Documents", href: "/documents", icon: FileText, module: "documents" },
    ],
  },
  {
    label: "Admin",
    items: [
      { label: "Team", href: "/admin/users", icon: Users, module: "users" },
      { label: "Integrations", href: "/admin/platform", icon: Plug, module: "platform" },
    ],
  },
];
