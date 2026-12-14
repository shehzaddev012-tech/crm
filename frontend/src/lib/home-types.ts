export type Scope = "mine" | "team";

/** One open task on a deal, as the Home screen shows it. */
export interface HomeRow {
  id: string;
  dealId: string;
  propertyId: string;
  title: string;
  kind: string;
  due: string | null; // YYYY-MM-DD
  propertyName: string;
  propertyCity: string | null;
  assetType: string | null;
  stage: string;
  waitingOn: string | null;
  assignee: string | null;
  assigneeId: string | null;
}

/** One active deal with the next step on it. */
export interface HomeDeal {
  id: string;
  propertyId: string;
  propertyName: string;
  propertyCity: string | null;
  assetType: string | null;
  stage: string;
  lead: string | null;
  waitingOn: string | null;
  nextAction: string | null;
  nextAssignee: string | null;
  nextDue: string | null; // YYYY-MM-DD
}

export interface HomeData {
  today: string; // YYYY-MM-DD
  /** Overdue or due today, oldest first. */
  attention: HomeRow[];
  /** Due today or later, soonest first. */
  upcoming: HomeRow[];
  /** Every active (not closed, not set aside) deal in this view, by property. */
  deals: HomeDeal[];
}
