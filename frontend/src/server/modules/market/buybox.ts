/**
 * The EquitiFy acquisition buy box, as the client wrote it: location first, then cap rate, tenant credit, lease and
 * property type. Each listing gets points out of 100, the reasons behind them, and Pursue / Watch / Pass.
 * This is a first screen only: Pursue means "worth researching", never "approved".
 */
import type { Reason } from "./schema";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export const MARKETS: Record<string, { tier: "established" | "high_growth" | "emerging" | "land"; label: string }> = {};
const addMarkets = (tier: (typeof MARKETS)[string]["tier"], label: string, cities: string[]) => cities.forEach((c) => (MARKETS[norm(c)] = { tier, label }));
addMarkets("established", "Established market", ["Dallas", "Richardson", "Plano", "Arlington", "Irving", "Mansfield", "Fort Worth"]);
addMarkets("high_growth", "High-growth market", ["Frisco", "McKinney", "Allen", "Wylie", "Grapevine", "Lewisville", "Flower Mound"]);
addMarkets("emerging", "Emerging growth market", ["Prosper", "Celina", "Anna", "Melissa", "Cross Roads", "Crossroads", "Princeton", "Northlake"]);
addMarkets("land", "Long-term land market", ["Sherman", "Bonham", "Honey Grove", "Bells", "Ector"]);

/** The rest of the Dallas-Fort Worth area: DFW is the first priority, but these cities are not on the named lists. */
const OTHER_DFW = new Set([
  "Addison", "Aledo", "Argyle", "Aubrey", "Azle", "Balch Springs", "Bedford", "Benbrook", "Burleson", "Carrollton", "Cedar Hill",
  "Colleyville", "Coppell", "Corinth", "Crowley", "DeSoto", "Denton", "Duncanville", "Euless", "Fairview", "Farmers Branch", "Fate",
  "Forest Hill", "Forney", "Garland", "Glenn Heights", "Grand Prairie", "Granbury", "Haltom City", "Haslet", "Heath",
  "Hickory Creek", "Highland Village", "Hudson Oaks", "Hurst", "Hutchins", "Keller", "Kennedale", "Krum", "Lake Dallas", "Lake Worth",
  "Lancaster", "Lantana", "Lavon", "Little Elm", "Lucas", "Midlothian", "Mesquite", "Murphy", "North Richland Hills", "Oak Point",
  "Ovilla", "Parker", "Pilot Point", "Red Oak", "Rhome", "Richland Hills", "River Oaks", "Roanoke", "Rockwall", "Rowlett", "Royse City",
  "Sachse", "Saginaw", "Sanger", "Seagoville", "Southlake", "Sunnyvale", "Terrell", "The Colony", "Trophy Club", "University Park",
  "Highland Park", "Watauga", "Waxahachie", "Weatherford", "Westlake", "Westworth Village", "White Settlement", "Willow Park",
  "Cleburne", "Ennis", "Godley", "Joshua", "Justin", "Ponder", "Josephine", "Nevada", "Lowry Crossing", "Van Alstyne", "Howe",
  "Gunter",
].map(norm));

/** Property types in the buy box. Office, industrial and multifamily are not. */
const BOX_TYPES = new Set(["gas_convenience", "stnl", "ground_lease", "multi_tenant_retail", "retail", "medical", "land"]);

/** Highway corridors and frontage words from the buy box. */
const CORRIDORS: [RegExp, string][] = [
  [/\bus[\s-]?75\b|central expy|central expressway/i, "US-75"],
  [/sam rayburn|\bsh[\s-]?121\b|\bhwy\.? ?121\b/i, "SH-121 / Sam Rayburn"],
  [/dallas north tollway|\bdnt\b/i, "Dallas North Tollway"],
  [/george bush|\bpgbt\b|\bsh[\s-]?190\b/i, "President George Bush Turnpike"],
  [/\bus[\s-]?380\b|\bhwy\.? ?380\b/i, "US-380"],
  [/preston r(oa)?d|\bsh[\s-]?289\b/i, "Preston Road / SH-289"],
  [/\bsh[\s-]?78\b|\bhwy\.? ?78\b/i, "SH-78"],
  [/\bi[\s-]?35\s?e\b|\bih[\s-]?35\s?e\b|stemmons/i, "I-35E"],
  [/\bi[\s-]?35\s?w\b|\bih[\s-]?35\s?w\b/i, "I-35W"],
  [/\bi[\s-]?30\b|\bih[\s-]?30\b/i, "I-30"],
  [/\bi[\s-]?20\b|\bih[\s-]?20\b/i, "I-20"],
  [/\bi[\s-]?635\b|lbj fwy|lbj freeway/i, "I-635"],
  [/\bsh[\s-]?114\b|\bhwy\.? ?114\b/i, "SH-114"],
  [/\bsh[\s-]?183\b|airport fwy|airport freeway/i, "SH-183"],
  [/\bus[\s-]?377\b|\bhwy\.? ?377\b/i, "US-377"],
];
const FRONTAGE = /\b(fwy|freeway|hwy|highway|expy|expressway|tollway|interstate|frontage|service r(oa)?d|interchange|turnpike|loop \d+)\b/i;
const CORNER = /hard corner|signali[sz]ed|lighted corner|\bcorner\b|intersection/i;

const TIER1 = [
  "QuikTrip", "QT", "7-Eleven", "7 Eleven", "Murphy USA", "Circle K", "RaceTrac", "Chick-fil-A", "McDonald's", "McDonalds", "Raising Cane's",
  "Raising Canes", "In-N-Out", "Whataburger", "Taco Bell", "Chipotle", "CAVA", "Starbucks", "H-E-B", "HEB", "Kroger", "Tom Thumb", "Target",
  "Walmart", "Costco", "Home Depot", "Lowe's", "Lowes", "Sherwin-Williams", "Sherwin Williams", "AutoZone", "Chase", "Bank of America",
  "Wells Fargo", "Medical City", "HCA", "DaVita", "Fresenius",
  // "Other financially strong national fuel operators" (the buy box pursues the Chevron and Shell corners).
  "Shell", "Exxon", "Chevron", "Valero", "Texaco",
];
const TIER2 = ["Five Guys", "Outback", "Portillo's", "Portillos", "Cracker Barrel", "Take 5"];
const DEPRIORITIZED = ["Walgreens", "Chuck E. Cheese", "Chuck E Cheese", "Montessori"];

const has = (text: string, names: string[]) => {
  const t = ` ${norm(text)} `;
  return names.find((n) => t.includes(` ${norm(n)} `)) ?? null;
};

export interface Facts {
  name?: string | null; address_line?: string | null; city?: string | null; state?: string | null;
  property_type?: string | null; tenant_name?: string | null; asking_price?: number | null; cap_rate?: number | null;
  building_sf?: number | null; land_acres?: number | null; year_built?: number | null; lease_type?: string | null;
  lease_years?: number | null; description?: string | null;
}

/** Guesses the CRM property type from listing words. */
export function guessType(text: string): string | null {
  const t = text.toLowerCase();
  if (/gas station|c-store|convenience|fuel|truck stop|travel center|7-eleven|7 eleven|quiktrip|circle k|racetrac|murphy usa|\b(shell|exxon|chevron|valero|texaco)\b/.test(t)) return "gas_convenience";
  if (/ground lease/.test(t)) return "ground_lease";
  if (/shopping center|strip center|retail center|multi-tenant|multi tenant|plaza/.test(t)) return "multi_tenant_retail";
  if (/single tenant|stnl|absolute nnn|net lease|freestanding|drive[- ]thru|drive[- ]through|qsr/.test(t)) return "stnl";
  if (/medical|urgent care|emergency room|dialysis|dental|clinic/.test(t)) return "medical";
  if (/\bland\b|acres|\bpad\b|pad site|outparcel|lot\b/.test(t)) return "land";
  if (/multifamily|apartment|units\b/.test(t)) return "multifamily";
  if (/industrial|warehouse|flex/.test(t)) return "industrial";
  if (/office/.test(t)) return "office";
  if (/retail|restaurant|bank|branch/.test(t)) return "retail";
  return null;
}

export function evaluate(f: Facts): { score: number; decision: "pursue" | "watch" | "pass"; reasons: Reason[] } {
  const reasons: Reason[] = [];
  const add = (label: string, points: number, tone: Reason["tone"] = points > 0 ? "good" : points < 0 ? "bad" : "neutral") => reasons.push({ label, points, tone });
  const text = [f.name, f.address_line, f.tenant_name, f.description].filter(Boolean).join(" ");
  const type = f.property_type ?? guessType(text);
  const isLand = type === "land";
  let hardPass: string | null = null;

  // 1. Location (up to 40)
  const state = (f.state ?? "").trim().toLowerCase();
  const inTexas = state === "tx" || state === "texas";
  const market = f.city && (inTexas || !state) ? MARKETS[norm(f.city)] : undefined;
  if (state && !inTexas) { add(`Outside Texas (${f.city ? `${f.city}, ` : ""}${f.state})`, -20); hardPass = "Outside the target markets"; }
  else if (market) {
    const pts = market.tier === "land" ? (isLand ? 25 : 15) : market.tier === "emerging" ? 22 : 25;
    add(`${f.city}: ${market.label}`, pts);
  } else if (inTexas && f.city && OTHER_DFW.has(norm(f.city))) add(`${f.city}: DFW, not a named market`, 15);
  else if (inTexas) add(`${f.city ?? "Texas"}: other Texas market`, 8);
  else add("City or state not known yet", 0);

  const corridor = CORRIDORS.find(([re]) => re.test(text));
  if (corridor) add(`On a priority corridor: ${corridor[1]}`, 10);
  else if (FRONTAGE.test(text)) add("Highway or frontage road address", 7);
  if (CORNER.test(text)) add("Corner or signalized intersection", 5);

  // 2. Cap rate (up to 20). Land is bought for the dirt, so no cap rate is expected.
  const cap = f.cap_rate;
  // A listed cap rate means it is bought for income, so it counts even when the site is a pad or outparcel.
  if (cap == null) add(isLand ? "Land: judged on location, not cap rate" : "Cap rate not listed", 0);
  else if (cap >= 6) add(`${cap.toFixed(2)}% cap: meets 6%+`, 20);
  else if (cap >= 5) add(`${cap.toFixed(2)}% cap: only for exceptional location and credit`, 6);
  else add(`${cap.toFixed(2)}% cap: below 5% needs principal approval`, -10);

  // 3. Tenant (up to 20)
  const bad = has(text, DEPRIORITIZED);
  const t1 = has(text, TIER1);
  const t2 = has(text, TIER2);
  if (bad) { add(`Deprioritized tenant: ${bad}`, -20); hardPass = hardPass ?? `Deprioritized tenant (${bad})`; }
  else if (t1) add(`Tier 1 tenant: ${t1}`, 20);
  else if (t2) add(`Tier 2 tenant: ${t2}`, 10);
  else if (!isLand) add("Tenant credit not shown", 0);

  // 4. Lease (up to 10)
  const leaseText = `${f.lease_type ?? ""} ${text}`.toLowerCase();
  if (/absolute nnn|absolute net|nnn|triple net|ground lease/.test(leaseText)) add("NNN or ground lease", 5);
  const years = f.lease_years ?? (() => { const m = text.match(/(\d{1,2}(?:\.\d)?)\+?\s*(?:yrs?|years?)\s*(?:remaining|left|firm|term)/i); return m ? Number(m[1]) : null; })();
  if (years != null) add(`${years} years of lease left${years >= 10 ? "" : ", wants 10+"}`, years >= 10 ? 5 : years < 5 ? -5 : 0);

  // 5. Property type (up to 10)
  const typePts: Record<string, [number, string]> = {
    gas_convenience: [10, "Gas station or c-store: highest priority"], stnl: [10, "Single-tenant net lease: highest priority"],
    ground_lease: [10, "Ground lease: highest priority"], multi_tenant_retail: [8, "Shopping center"], retail: [7, "Retail"],
    medical: [7, "Medical retail"], land: [7, "Land or pad site"], multifamily: [2, "Multifamily: selective only"],
    office: [0, "Office: not in the buy box"], industrial: [0, "Industrial: not in the buy box"],
  };
  if (type && typePts[type]) add(typePts[type][1], typePts[type][0]);

  // 6. Building age (the buy box prefers modern; older only with great location and tenant)
  if (f.year_built) {
    const age = new Date().getFullYear() - f.year_built;
    if (age <= 15) add(`Built ${f.year_built}: modern`, 3);
    else if (age > 40) add(`Built ${f.year_built}: older building`, -3);
  }

  const score = Math.max(0, Math.min(100, reasons.reduce((s, r) => s + r.points, 0)));
  // The decision follows the buy box rules; the score only ranks listings within a decision.
  //  Pursue: a named DFW market, a buy-box property type and a 6%+ cap (land: a land market, no cap needed).
  //  Watch:  in DFW but second look (5-5.99% cap, cap not listed, unnamed DFW city, land), or other Texas at 6%+.
  //  Pass:   outside Texas, deprioritized tenant, under 5% cap (principal approval), not a buy-box property type,
  //          or outside DFW without a 6%+ cap.
  const named = !!market && market.tier !== "land";
  const boxType = type == null || BOX_TYPES.has(type);
  if (!hardPass && /business only|business for sale|no real estate|real estate not included/i.test(text)) hardPass = "Business only, no real estate";
  if (!hardPass && cap != null && cap < 5) hardPass = "Cap rate under 5% needs principal approval";
  if (!hardPass && !boxType) hardPass = `${type} is not a buy-box property type`;
  let decision: "pursue" | "watch" | "pass";
  if (hardPass) decision = "pass";
  else if (isLand && market?.tier === "land") decision = "pursue";
  else if (named && type != null && !isLand && cap != null && cap >= 6) decision = "pursue";
  else if (market || (f.city && OTHER_DFW.has(norm(f.city)))) decision = "watch"; // DFW: second look
  else if ((inTexas || !state) && cap != null && cap >= 6) decision = "watch"; // other Texas: second priority, 6%+ only
  else decision = "pass";
  if (decision === "pass" && !hardPass && inTexas && !market) reasons.unshift({ label: "Pass: outside DFW without a 6%+ cap", points: 0, tone: "bad" });
  if (hardPass) reasons.unshift({ label: `Pass: ${hardPass}`, points: 0, tone: "bad" });
  return { score, decision, reasons };
}
