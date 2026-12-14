export type Scope = "mine" | "team";

/** One open task on a deal, as the Home screen shows it. */
export interface HomeRow {
  id: string;
  dealId: string;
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

export interface HomeData {
  today: string; // YYYY-MM-DD
  /** Overdue or due today, oldest first. */
  attention: HomeRow[];
  /** Due today or later, soonest first. */
  upcoming: HomeRow[];
}
