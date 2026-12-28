import {
  Activity,
  BookUser,
  Building2,
  CalendarClock,
  CheckSquare,
  ClipboardCheck,
  Calculator,
  FileSignature,
  FileText,
  GitBranch,
  Home,
  KeyRound,
  Landmark,
  List,
  FolderOpen,
  Percent,
  Phone,
  PhoneOff,
  Plug,
  ScrollText,
  Radar,
  MailOpen,
  BarChart3,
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

export interface NavSection {
  key: string;
  label: string;
  /** Where the top tab links to. */
  href: string;
  module?: string;
  /** Path prefixes that belong to this section (the tab stays highlighted on them). */
  prefixes: string[];
  /** Second-level links shown under the top bar while inside the section. */
  items: NavItem[];
}

/** Four top tabs, like the working demo: Home, Deals, Contacts, Closed properties. */
export const SECTIONS: NavSection[] = [
  {
    key: "home",
    label: "Home",
    href: "/",
    module: "dashboard",
    prefixes: ["/"],
    items: [],
  },
  {
    key: "deals",
    label: "Deals",
    href: "/pipeline",
    module: "pipeline",
    prefixes: ["/pipeline", "/properties", "/on-market", "/offers", "/contracts", "/loans"],
    items: [
      { label: "Deals", href: "/pipeline", icon: GitBranch, module: "pipeline" },
      { label: "Properties", href: "/properties", icon: Building2, module: "properties" },
      { label: "On-market", href: "/on-market", icon: Radar, module: "properties" },
      { label: "Offers", href: "/offers", icon: FileSignature, module: "offers" },
      { label: "Checklists", href: "/contracts", icon: ClipboardCheck, module: "contracts" },
      { label: "Financing", href: "/loans", icon: Landmark, module: "debt" },
    ],
  },
  {
    key: "contacts",
    label: "Contacts",
    href: "/people",
    module: "contacts",
    prefixes: ["/people", "/organizations", "/documents", "/do-not-call"],
    items: [
      { label: "People", href: "/people", icon: BookUser, module: "contacts" },
      { label: "Lenders", href: "/organizations?org_type=lender", icon: Landmark, module: "contacts" },
      { label: "Documents", href: "/documents", icon: FileText, module: "documents" },
      { label: "Mail & Drive", href: "/mail", icon: MailOpen, module: "documents" },
      { label: "Do not call", href: "/do-not-call", icon: PhoneOff, module: "compliance" },
    ],
  },
  {
    key: "calls",
    label: "Calls",
    href: "/calls",
    module: "outreach",
    prefixes: ["/calls"],
    items: [
      { label: "Call queue", href: "/calls", icon: Phone, module: "outreach" },
      { label: "Team dashboard", href: "/calls/team", icon: Activity, module: "outreach" },
      { label: "Scripts", href: "/calls/scripts", icon: ScrollText, module: "outreach" },
      { label: "30-day results", href: "/calls/results", icon: BarChart3, module: "outreach" },
    ],
  },
  {
    key: "transactions",
    label: "Transactions",
    href: "/transactions",
    prefixes: ["/transactions", "/form-library"],
    items: [
      { label: "Transactions", href: "/transactions", icon: List },
      { label: "Form Library", href: "/form-library", icon: FolderOpen },
    ],
  },
  {
    key: "closed",
    label: "Closed properties",
    href: "/closings",
    module: "closing",
    prefixes: ["/closings"],
    items: [],
  },
];

export const ADMIN_ITEMS: NavItem[] = [
  { label: "Team", href: "/admin/users", icon: Users, module: "users" },
  { label: "Integrations", href: "/admin/platform", icon: Plug, module: "platform" },
];

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Flat grouping for the command menu. */
export const NAV: NavGroup[] = [
  ...SECTIONS.filter((s) => s.items.length > 0).map((s) => ({ label: s.label, items: s.items })),
  { label: "Closed properties", items: [{ label: "Closed properties", href: "/closings", icon: KeyRound, module: "closing" }] },
  { label: "Admin", items: ADMIN_ITEMS },
];

const matches = (path: string, prefix: string) => (prefix === "/" ? path === "/" : path === prefix || path.startsWith(`${prefix}/`));

export function sectionFor(path: string): NavSection | undefined {
  return SECTIONS.find((s) => s.prefixes.some((p) => matches(path, p)));
}

/** A link with a query string (like the lender list) is active only when that query is present. */
export function isActivePath(path: string, href: string, search = ""): boolean {
  const [base, query] = href.split("?");
  if (!matches(path, base)) return false;
  if (query) return search.includes(query);
  // Plain "/organizations" must not light up while the lender list is open.
  return !(path === "/organizations" && search.includes("org_type=lender"));
}
