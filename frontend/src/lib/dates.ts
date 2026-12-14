/** Dates are plain YYYY-MM-DD strings; they are formatted without time zones so a due date never shifts a day. */
/** Today in the server's local time as YYYY-MM-DD. */
export const localDay = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

export function shortDate(iso: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  return at(iso).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
}

export function readableDate(iso: string, today: string): string {
  return shortDate(iso, { month: "short", day: "numeric", year: iso.slice(0, 4) !== today.slice(0, 4) ? "numeric" : undefined });
}

/** "Today", "Overdue · Dec 3" or "Dec 18". */
export function dueLabel(due: string | null, today: string): string {
  if (!due) return "";
  if (due === today) return "Today";
  return (due < today ? "Overdue · " : "") + readableDate(due, today);
}

export const present = (values: Array<string | null | undefined | false>) => values.filter(Boolean).join(" · ");

/** Lower-case, accent-free text so "Café" matches "cafe" and "triple net" matches "nnn". */
export const searchTerm = (value: string) =>
  value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[’']/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\btriple net\b/g, "nnn")
    .trim();

const STREET: Record<string, string> = {
  ln: "lane", dr: "drive", st: "street", rd: "road", ave: "avenue", blvd: "boulevard", ct: "court", ste: "suite",
  hwy: "highway", pkwy: "parkway", w: "west", e: "east", n: "north", s: "south",
};
const word = (w: string) => STREET[w] ?? w;

/** Every word of the query must appear in the fields (whole word, abbreviation or prefix). */
export function matches(query: string, ...fields: Array<string | null | undefined>): boolean {
  if (!query) return true;
  const words = searchTerm(fields.filter(Boolean).join(" ")).split(" ");
  const full = new Set(words.map(word));
  return query.split(" ").every((q) => full.has(word(q)) || (q.length > 1 && !/^\d+$/.test(q) && words.some((w) => w.includes(q))));
}
