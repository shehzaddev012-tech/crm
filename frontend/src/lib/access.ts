/**
 * Access model (enforced on the server; the UI only hides what the server would refuse):
 *  - admin:   every deal and task.
 *  - member:  deals they lead, were given a task on, or that were shared with them, with every task on those deals.
 *  - limited: only deals they lead or hold a task on, and only their own tasks.
 */
export type Role = "admin" | "member" | "limited";

/** May switch Home to the Team view (everyone on the deals they are authorized for). */
export const canViewTeam = (role: string) => role === "admin" || role === "member";
