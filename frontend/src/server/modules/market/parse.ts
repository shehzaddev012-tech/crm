/**
 * Turning listing alerts and exports into listing facts.
 * - Alert emails (Crexi, LoopNet, CoStar): every US address in the email is one listing; the lines around it give
 *   the name, price, cap rate, size and link. Works without knowing the exact email layout.
 * - Exports (CSV or .xlsx from Crexi "Export Results" or CoStar): columns are found by their header names.
 */
import { inflateRawSync, inflateSync } from "node:zlib";

import { parseTable } from "@/lib/table";

import { guessType } from "./buybox";

export interface Draft {
  source: string; source_id: string | null; url: string | null; name: string | null;
  address_line: string | null; city: string | null; state: string | null; postal_code: string | null;
  property_type: string | null; tenant_name: string | null; asking_price: number | null; cap_rate: number | null;
  building_sf: number | null; land_acres: number | null; year_built: number | null; lease_type: string | null;
  lease_years: number | null; broker: string | null; description: string | null;
}
const blank = (source: string): Draft => ({
  source, source_id: null, url: null, name: null, address_line: null, city: null, state: null, postal_code: null, property_type: null,
  tenant_name: null, asking_price: null, cap_rate: null, building_sf: null, land_acres: null, year_built: null, lease_type: null,
  lease_years: null, broker: null, description: null,
});

// ---- numbers ----

export function money(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = String(s).replace(/,/g, "").match(/\$?\s*(\d+(?:\.\d+)?)\s*(mm|m|million|k)?\b/i);
  if (!m) return null;
  const n = Number(m[1]) * (/^m/i.test(m[2] ?? "") ? 1_000_000 : /^k/i.test(m[2] ?? "") ? 1_000 : 1);
  return n >= 1000 ? n : null;
}
export function pct(s: string | null | undefined): number | null {
  if (s == null || s === "") return null;
  const m = String(s).match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  let n = Number(m[1]);
  if (n > 0 && n < 0.3 && !String(s).includes("%")) n *= 100; // 0.064 means 6.4%
  return n > 0 && n < 30 ? Math.round(n * 100) / 100 : null;
}
const num = (s: string | null | undefined) => {
  if (s == null) return null;
  const m = String(s).replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};

// ---- sources and links ----

export function sourceOf(from: string | null | undefined): string {
  const f = (from ?? "").toLowerCase();
  return f.includes("crexi") ? "crexi" : f.includes("loopnet") ? "loopnet" : f.includes("costar") ? "costar" : "other";
}

/** Listing id from a Crexi or LoopNet link, also when it sits inside a tracking link. */
export function listingFromUrl(url: string): { source: string; id: string; slug: string | null; url: string } | null {
  let u = url;
  // Crexi (SparkPost) tracking links carry the target zlib-compressed: .../c/eJy...; the real link is its l= value.
  const z = u.match(/\/c\/(eJ[A-Za-z0-9_-]+)/);
  if (z) {
    try {
      const q = new URLSearchParams(inflateSync(Buffer.from(z[1].replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf-8"));
      if (q.get("l")) u = q.get("l")!;
    } catch { /* not a compressed link */ }
  }
  for (let i = 0; i < 3; i++) {
    try { const d = decodeURIComponent(u); if (d === u) break; u = d; } catch { break; }
  }
  const c = u.match(/crexi\.com\/(?:properties|lease\/properties)\/(\d+)(?:\/([a-z0-9-]+))?/i);
  if (c) return { source: "crexi", id: c[1], slug: c[2] ?? null, url: `https://www.crexi.com/properties/${c[1]}${c[2] ? `/${c[2]}` : ""}` };
  const l = u.match(/loopnet\.com\/Listing\/([^/?#"]+)\/(\d+)/i);
  if (l) return { source: "loopnet", id: l[2], slug: l[1], url: `https://www.loopnet.com/Listing/${l[1]}/${l[2]}/` };
  return null;
}

// ---- email ----

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', bull: "•", middot: "·" };
export const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m);

/** HTML email -> lines of text. Each link is kept as a trailing [[url]] marker. */
export function htmlLines(html: string): string[] {
  const s = html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => `${inner} [[${decode(href)}]] `)
    .replace(/<(br|\/p|\/div|\/tr|\/td|\/th|\/li|\/h\d|\/table|p|div|tr|li|h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decode(s).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
}

const STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|Texas";
const FULL = new RegExp(`^(\\d[^,]{2,80}),\\s*([A-Za-z .'-]{2,40}),\\s*(${STATES})\\b\\.?\\s*(\\d{5})?(?:-\\d{4})?`, "i");
const CITY_LINE = new RegExp(`^([A-Za-z .'-]{2,40}),\\s*(${STATES})\\b\\.?\\s*(\\d{5})?(?:-\\d{4})?$`, "i");
const STREET = /^(\d{1,6}[A-Za-z]?\s+[^,]{2,70}|(?:nw|ne|sw|se|n|s|e|w)?\s*(?:corner|c\/o|hwy|highway|fm|sh|us|i-?)\b[^,]{2,70})$/i;
const NOISE = /unsubscribe|privacy|preferences|view (in|this)|manage|©|copyright|all rights|saved search|new listings? (match|for)|^view (om|flyer|listing|property|details)$|^request info$|^see all|^crexi$|^loopnet$|^\d+ new/i;
const linkOf = (l: string) => [...l.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);
const strip = (l: string) => l.replace(/\[\[[^\]]+\]\]/g, "").trim();

interface Anchor { at: number; street: string; city: string; state: string; zip: string | null; span: number }

function anchors(lines: string[]): Anchor[] {
  const out: Anchor[] = [];
  for (let i = 0; i < lines.length; i++) {
    const t = strip(lines[i]);
    const f = t.match(FULL);
    if (f) { out.push({ at: i, street: f[1].trim(), city: f[2].trim(), state: f[3], zip: f[4] ?? null, span: 1 }); continue; }
    const c = t.match(CITY_LINE);
    const prev = i > 0 ? strip(lines[i - 1]) : "";
    if (c && STREET.test(prev) && !out.some((a) => a.at === i - 1)) out.push({ at: i - 1, street: prev, city: c[1].trim(), state: c[2], zip: c[3] ?? null, span: 2 });
  }
  // Cards often show the address twice (title line and address line): keep one per street.
  return out.filter((a, k) => !out.slice(0, k).some((b) => b.street.toLowerCase() === a.street.toLowerCase() && a.at - b.at < 8));
}

function factsFrom(block: string[], d: Draft) {
  const text = block.map(strip).join(" \n ");
  // The first dollar figure that is not a rent, a per-unit price or an income figure (NOI, household income).
  const price = [...text.matchAll(/(noi|income|hhi|ahi|rent|per\s*\w+|\/\s*key)?[:\s]*\$\s?\d[\d,]*(?:\.\d+)?\s*(?:mm|m|million|k)?\b(?!\s*\/\s*(?:sf|sq|ac|yr|mo|key|unit|door))(?!\+?\s*(?:(?:avg|a?h+i|household|median|income|noi|per)\b))/gi)]
    .find((m) => !m[1])?.[0].replace(/^[:\s]+/, "");
  d.asking_price = price ? money(price) : null;
  const cap = text.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:in-place |pro forma )?cap/i) ?? text.match(/cap(?:\s*rate)?\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%/i);
  d.cap_rate = cap ? pct(cap[1] + "%") : null;
  const sf = text.match(/(\d[\d,]*)\s*(?:sf|sq\.?\s?ft|square feet)\b/i);
  d.building_sf = sf ? num(sf[1]) : null;
  const ac = text.match(/(\d+(?:\.\d+)?)\s*(?:\+\/-\s*)?(?:ac|acres?)\b/i) ?? text.match(/\+\/-\s*(\d+(?:\.\d+)?)\s*acres?/i);
  d.land_acres = ac ? num(ac[1]) : null;
  const yb = text.match(/(?:built|constructed|construction)[^\d]{0,12}((?:19|20)\d{2})|((?:19|20)\d{2})\s*(?:construction|build|built)/i);
  d.year_built = yb ? Number(yb[1] ?? yb[2]) : null;
  const yrs = text.match(/(\d{1,2}(?:\.\d)?)\+?\s*(?:yrs?|years?)\s*(?:remaining|left|firm)/i)
    ?? text.match(/\b(?:new\s+)?(\d{1,2})[- ]?(?:yr|year)s?\b[^\n|]{0,25}\blease/i);
  d.lease_years = yrs ? Number(yrs[1]) : null;
  if (/absolute nnn|absolute net|\babs\.? nnn/i.test(text)) d.lease_type = "absolute_nnn";
  else if (/ground lease/i.test(text)) d.lease_type = "ground_lease";
  else if (/\bnnn\b|triple net/i.test(text)) d.lease_type = "nnn";
  d.description = block.map(strip).filter((l) => l && !NOISE.test(l)).join(" | ").slice(0, 2000);
}

// Company footers (Crexi, CoStar/LoopNet offices) are never listings.
const FOOTER = /5510 lincoln blvd|1201 wilson b(?:lvd|oulevard)|\b1331 l street\b/i;
const TAIL = new RegExp(`(?:^|[,|•]\\s*)([A-Za-z][A-Za-z .'-]{1,40}),\\s*(${STATES})\\b\\.?\\s*(\\d{5})?(?:-\\d{4})?\\s*$`, "i");
const VIEW = /^(view|request|download|offering memorandum|due diligence|contact|call|email|share|see |save|get the)/i;
// The category line of a card: "Retail • Net Lease • 6% Cap", "Land".
const KIND = /^(retail|land|office|industrial|mixed use|multifamily|hospitality|special purpose|healthcare|medical|self storage|senior living|business for sale)\b\s*(•|$)/i;

/** The site's own category wins over word guesses: an outparcel for a bank listed as Retail is not land. */
function typeFor(kind: string | null, words: string): string | null {
  const g = guessType(words);
  switch ((kind ?? "").toLowerCase()) {
    case "land": return "land";
    case "office": return g === "medical" ? "medical" : "office";
    case "industrial": return "industrial";
    case "multifamily": return "multifamily";
    case "healthcare": case "medical": return "medical";
    case "retail": return g && !["land", "office", "industrial", "multifamily"].includes(g) ? g : "retail";
    default: return g;
  }
}

/** Cards whose links all point at one listing: every line from the card's first link to the next card's. */
function byListing(lines: string[], src: string, subject: string): Draft[] {
  const groups: { id: string; l: NonNullable<ReturnType<typeof listingFromUrl>>; lines: string[] }[] = [];
  let cur: (typeof groups)[number] | null = null;
  for (const line of lines) {
    const urls = linkOf(line);
    const hit = urls.map(listingFromUrl).find(Boolean) ?? null;
    if (hit) {
      const key = `${hit.source}:${hit.id}`;
      const known = groups.find((g) => `${g.l.source}:${g.id}` === key);
      if (known) { cur = known; known.lines.push(line); continue; }
      cur = { id: hit.id, l: hit, lines: [line] };
      groups.push(cur);
    } else if (urls.length) cur = null; // a link to anything else (footer, "see all") ends the card
    else if (cur) cur.lines.push(line);
  }
  const out: Draft[] = [];
  for (const g of groups) {
    const text = g.lines.map(strip).filter((l) => l && l !== "•" && !NOISE.test(l));
    const d = blank(g.l.source === "crexi" || g.l.source === "loopnet" ? g.l.source : src);
    d.source_id = g.id; d.url = g.l.url;
    // Address: the last line ending in "City, ST zip"; the part before the city is the street.
    // Address: a "City, ST" line; one with a street number first, else the card's linked one, else the first
    // (a broker's own office city comes later in the email).
    const linkedText = new Set(g.lines.filter((l) => linkOf(l).length).map(strip));
    const cands = text.filter((l) => !VIEW.test(l) && TAIL.test(l));
    const pick = cands.find((l) => /^\d/.test(l) && !l.includes("|")) ?? [...cands].reverse().find((l) => linkedText.has(l)) ?? cands[0];
    let addrLine = "";
    for (const line of pick ? [pick] : []) {
      const m = line.match(TAIL)!;
      d.city = m[1].trim(); d.state = /^texas$/i.test(m[2]) ? "TX" : m[2].toUpperCase(); d.postal_code = m[3] ?? null;
      let street = line.slice(0, m.index).replace(/[,|•]\s*$/, "").trim();
      street = street.replace(/,?\s*(texas|tx)\.?$/i, "").replace(new RegExp(`[,\\s]*${d.city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"), "").replace(/[,\s]+$/, "");
      // "$3.4M | 6% CAP | Waco, TX" style lines carry no street.
      d.address_line = street && !/\$|%|\bcap\b/i.test(street) ? street.slice(0, 255) : null;
      addrLine = line;
    }
    if (!d.city || FOOTER.test(text.join(" "))) continue;
    factsFrom(g.lines, d);
    let kind = text.find((l) => KIND.test(l))?.match(KIND)?.[1] ?? null;
    // Detail layouts (broker emails) list "Label" then its value on the next line.
    const kv = (re: RegExp) => { const i = text.findIndex((l) => re.test(l)); return i >= 0 && i + 1 < text.length ? text[i + 1] : null; };
    const v = {
      price: kv(/^asking price$/i), cap: kv(/^cap rate$/i), type: kv(/^property type$/i), sub: kv(/^sub ?type$/i), lease: kv(/^lease type$/i),
      term: kv(/^remaining term$/i), sf: kv(/^(square footage|building size|net rentable.*)$/i), acres: kv(/^lot size \(acres\)$/i), built: kv(/^year built$/i),
    };
    if (v.price && money(v.price)) d.asking_price = money(v.price);
    if (v.cap && pct(v.cap)) d.cap_rate = pct(v.cap);
    if (v.type && KIND.test(v.type)) kind = v.type.match(KIND)![1];
    if (v.lease) d.lease_type = /abs/i.test(v.lease) ? "absolute_nnn" : /ground/i.test(v.lease) ? "ground_lease" : /nnn|triple/i.test(v.lease) ? "nnn" : d.lease_type;
    if (v.term && num(v.term) != null && num(v.term)! < 100) d.lease_years = num(v.term);
    if (v.sf && num(v.sf)) d.building_sf = num(v.sf);
    if (v.acres && num(v.acres)) d.land_acres = num(v.acres);
    if (v.built && /^(19|20)\d{2}$/.test(v.built.trim())) d.year_built = Number(v.built.trim());
    const nameish = (l: string) => l.length > 3 && l !== addrLine && !VIEW.test(l) && !NOISE.test(l) && !KIND.test(l) && !/^\$|^for (sale|lease)$|^\W+$/i.test(l) && !(TAIL.test(l) && !/[|\-–]/.test(l));
    const linked = g.lines.filter((l) => linkOf(l).length).map(strip).filter(nameish);
    const plain = text.filter(nameish);
    d.name = (linked[0] ?? plain[0] ?? (g.l.slug ? g.l.slug.replace(/-/g, " ") : null) ?? subject.slice(0, 120)) || null;
    d.property_type = typeFor(kind, `${d.name} ${v.sub ?? ""} ${d.description}`);
    out.push(d);
  }
  return out;
}

// LoopNet alert cards: "12317 Seagoville Rd | Balch Springs, TX 75180 | Land | For Sale", then "10.35 AC | $650,000".
// Its links are encrypted tracking links (no listing id inside), so the card is known by its address.
const LN_CARD = new RegExp(`^(?:(.+?)\\s*\\|\\s*)?(\\d[^|]{2,80}?|[^|]{3,80}?)\\s*\\|\\s*([A-Za-z][A-Za-z .'-]{1,40}),\\s*(${STATES})\\b\\.?\\s*(\\d{5})?(?:-\\d{4})?\\s*\\|\\s*([^|]+?)\\s*(?:\\|\\s*(for sale|for lease|auction|sale|lease)\\b.*)?$`, "i");
const LN_TYPES: Record<string, string> = {
  land: "land", retail: "retail", restaurant: "stnl", "fast food": "stnl", "shopping center": "multi_tenant_retail",
  "health care": "medical", healthcare: "medical", medical: "medical", office: "office", industrial: "industrial",
  warehouse: "industrial", flex: "industrial", multifamily: "multifamily", hospitality: "other", "gas station": "gas_convenience",
  "convenience store": "gas_convenience", "service station": "gas_convenience", bank: "stnl", freestanding: "stnl",
};

function loopnetCards(lines: string[], subject: string): Draft[] {
  const at: { i: number; m: RegExpMatchArray }[] = [];
  lines.forEach((l, i) => { const m = strip(l).match(LN_CARD); if (m && !FOOTER.test(strip(l))) at.push({ i, m }); });
  return at.map(({ i, m }, k) => {
    const end = k + 1 < at.length ? at[k + 1].i : lines.length;
    let block = lines.slice(i, end);
    const stop = block.findIndex((l) => /^see (all )?search results|^your saved searches/i.test(strip(l)));
    if (stop > 0) block = block.slice(0, stop);
    const d = blank("loopnet");
    const [, title, street, city, state, zip, kind] = m;
    d.address_line = street.trim().slice(0, 255);
    d.city = city.trim(); d.state = /^texas$/i.test(state) ? "TX" : state.toUpperCase(); d.postal_code = zip ?? null;
    factsFrom(block, d);
    const k2 = kind.trim().toLowerCase();
    const words = `${title ?? ""} ${d.description}`;
    const base = LN_TYPES[k2] ?? null;
    const g = guessType(words);
    d.property_type = base === "retail" ? (g && !["land", "office", "industrial", "multifamily"].includes(g) ? g : "retail") : base ?? g;
    d.name = (title?.trim() || d.address_line) ?? subject.slice(0, 120);
    d.url = block.flatMap(linkOf).find((u) => /^https?:/i.test(u) && !/unsubscribe|preferences|privacy|subscription/i.test(u)) ?? null;
    return d;
  });
}

/** One alert email -> the listings in it. */
// Mail about our own listings or account (leads, inquiries, favorites, codes, portfolio stats) is not a listing alert.
export const NOT_ALERT = /requesting information|new leads? found|favorited|verification code|portfolio update|viewed your|saved your|inquir(y|ed)|message from|password|welcome to/i;

export function parseAlert(html: string, from: string | null, subject = ""): Draft[] {
  if (NOT_ALERT.test(subject)) return [];
  const lines = htmlLines(html);
  const src = sourceOf(from);
  // Emails whose links name listings (Crexi, LoopNet) are read card by card; others by their addresses.
  const cards = byListing(lines, src, subject);
  if (cards.length) return cards;
  if (src === "loopnet") { const ln = loopnetCards(lines, subject); if (ln.length) return ln; }
  const as = anchors(lines).filter((a) => !FOOTER.test(a.street));
  return as.map((a, k) => {
    // A card is its title, facts and then the address; after the address only a couple of plain lines (no new link).
    const start = Math.max(k ? as[k - 1].at + as[k - 1].span : 0, a.at - 8);
    let end = a.at + a.span - 1;
    const limit = Math.min(k + 1 < as.length ? as[k + 1].at - 1 : lines.length - 1, end + 2);
    while (end < limit && !linkOf(lines[end + 1]).length) end++;
    const block = lines.slice(start, end + 1);
    const d = blank(src);
    d.address_line = a.street.replace(/\s*\[\[.*$/, "").slice(0, 255);
    d.city = a.city; d.state = /^texas$/i.test(a.state) ? "TX" : a.state.toUpperCase(); d.postal_code = a.zip;
    factsFrom(block, d);
    // Links in the card. A bare listing link right after the address (pasted text) counts only for the last card,
    // since in an email a link there starts the next card.
    // The card's own link sits on its address or title line; earlier lines may still hold the previous card's
    // "View listing" link, so lines closest to the address come first.
    const own = lines.slice(a.at, end + 1);
    const earlier = lines.slice(start, a.at).reverse();
    let links = [...own, ...earlier].flatMap(linkOf);
    const next = lines[end + 1];
    if (k + 1 >= as.length && !links.some((u) => listingFromUrl(u)) && next && !strip(next)) links = [...links, ...linkOf(next).filter((u) => listingFromUrl(u))];
    const listing = links.map(listingFromUrl).find(Boolean) ?? null;
    if (listing) { d.source = listing.source; d.source_id = listing.id; d.url = listing.url; }
    else d.url = links.find((u) => /^https?:/i.test(u) && !/unsubscribe|preferences|privacy/i.test(u)) ?? null;
    const before = block.slice(0, a.at - start);
    // The title is the linked text of the card; else the last line that is not a price or a fact line.
    const titled = before.filter((l) => linkOf(l).length && strip(l).length > 3 && !NOISE.test(strip(l))).map(strip)[0];
    const name = titled ?? before.map(strip).filter((l) => l.length > 3 && !NOISE.test(l) && !/^\$|^\d+(\.\d+)?\s*(%|sf|ac)/i.test(l)).pop();
    d.name = (name ?? (listing?.slug ? listing.slug.replace(/-/g, " ") : null) ?? subject.slice(0, 120)) || null;
    return d;
  });
}

// ---- exports (CSV / XLSX) ----

const COLS: [keyof Draft, RegExp][] = [
  ["url", /url|link|web ?site/i],
  ["address_line", /^(property )?(street )?address( line)?( 1)?$|^street$|^location$/i],
  ["city", /^(property )?city$/i],
  ["state", /^(property )?state$/i],
  ["postal_code", /zip|postal/i],
  ["name", /^(property |listing )?name$|^title$|^listing$|^property$/i],
  ["asking_price", /asking|(sale |list(ing)? )?price|for sale price/i],
  ["cap_rate", /cap/i],
  ["property_type", /(property |secondary )?type|subtype|use$/i],
  ["tenant_name", /tenant|tenancy/i],
  ["building_sf", /building (size|sf)|\brba\b|bldg|square f|^sf$|^size$|gla/i],
  ["land_acres", /acre|lot size|land area/i],
  ["year_built", /year built|built/i],
  ["broker", /broker|agent|listed by|contact/i],
  ["source_id", /^(listing |property )?id$|listing id|property id/i],
];

/** Rows (first row = headers) -> listings. Rows without an address are skipped. */
export function parseRows(rows: string[][], fallbackSource = "upload"): { drafts: Draft[]; columns: Record<string, string> } {
  if (rows.length < 2) return { drafts: [], columns: {} };
  const head = rows[0].map((h) => h.trim());
  const map = new Map<keyof Draft, number>();
  for (const [key, re] of COLS) {
    const i = head.findIndex((h, j) => re.test(h) && ![...map.values()].includes(j));
    if (i >= 0) map.set(key, i);
  }
  const cell = (r: string[], k: keyof Draft) => { const i = map.get(k); return i == null ? null : (r[i] ?? "").trim() || null; };
  const drafts: Draft[] = [];
  for (const r of rows.slice(1)) {
    let addr = cell(r, "address_line");
    let city = cell(r, "city"), state = cell(r, "state"), zip = cell(r, "postal_code");
    if (addr && !city) { const f = addr.match(FULL); if (f) { addr = f[1]; city = f[2]; state = f[3]; zip = f[4] ?? zip; } }
    if (!addr) continue;
    const url = cell(r, "url");
    const listing = url ? listingFromUrl(url) : null;
    const d = blank(listing?.source ?? fallbackSource);
    Object.assign(d, {
      source_id: listing?.id ?? cell(r, "source_id"), url: listing?.url ?? url, name: cell(r, "name"), address_line: addr.slice(0, 255),
      city, state: state && /^texas$/i.test(state) ? "TX" : state, postal_code: zip, tenant_name: cell(r, "tenant_name"),
      asking_price: money(cell(r, "asking_price")), cap_rate: pct(cell(r, "cap_rate")), building_sf: num(cell(r, "building_sf")),
      land_acres: num(cell(r, "land_acres")), year_built: num(cell(r, "year_built")), broker: cell(r, "broker"),
    });
    const t = cell(r, "property_type");
    d.description = [t, ...r].filter(Boolean).join(" | ").slice(0, 2000);
    if (d.year_built && (d.year_built < 1700 || d.year_built > 2100)) d.year_built = null;
    drafts.push(d);
  }
  return { drafts, columns: Object.fromEntries([...map].map(([k, i]) => [k, head[i]])) };
}

/** Reads the first sheet of an .xlsx file into rows of text. */
export function readXlsx(buf: Buffer): string[][] {
  const files = unzip(buf);
  const xml = (n: string) => files.get(n)?.toString("utf-8") ?? "";
  const shared = [...xml("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => decode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const sheetName = [...files.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
  if (!sheetName) throw new Error("No sheet found in the file");
  const col = (ref: string) => ref.replace(/\d+/g, "").split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const rows: string[][] = [];
  for (const rm of xml(sheetName).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], body = cm[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let text = "";
      if (type === "s" && v != null) text = shared[Number(v)] ?? "";
      else if (type === "inlineStr") text = decode([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
      else if (v != null) text = decode(v);
      row[ref ? col(ref) : row.length] = text;
    }
    const filled = Array.from(row, (x) => x ?? "");
    if (filled.some((x) => x.trim())) rows.push(filled);
  }
  return rows;
}

function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This is not an .xlsx file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let k = 0; k < count && buf.readUInt32LE(p) === 0x02014b50; k++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf-8");
    p += 46 + nameLen + extraLen + commentLen;
    if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
  }
  return out;
}

/** An uploaded file (CSV, TSV or XLSX) -> rows. */
export function fileRows(name: string, buf: Buffer): string[][] {
  if (/\.xlsx$/i.test(name) || (buf[0] === 0x50 && buf[1] === 0x4b)) return readXlsx(buf);
  return parseTable(buf.toString("utf-8").replace(/^\uFEFF/, ""));
}
