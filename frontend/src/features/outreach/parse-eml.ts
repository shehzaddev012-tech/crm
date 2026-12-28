/** Reads a saved email (.eml, RFC 822 / MIME) into the few fields the timeline needs. */

export interface ParsedEmail {
  subject: string;
  from: string;
  fromAddress: string;
  to: string;
  date: Date | null;
  body: string;
  attachments: EmailAttachment[];
}

export interface EmailAttachment {
  name: string;
  type: string;
  size: number;
  /** Shown inside the message body (signature logos and the like) rather than attached. */
  inline: boolean;
  bytes: Uint8Array;
}

type Headers = Map<string, string>;

/** `raw` holds one character per byte, so each part can be decoded with its own charset. */
function toBytes(raw: string): Uint8Array {
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i) & 0xff;
  return out;
}

function decodeText(raw: string, charset = "utf-8"): string {
  try {
    return new TextDecoder(charset).decode(toBytes(raw));
  } catch {
    return new TextDecoder("utf-8").decode(toBytes(raw));
  }
}

function decodeBase64(s: string): string {
  try {
    return atob(s.replace(/[^A-Za-z0-9+/=]/g, ""));
  } catch {
    return "";
  }
}

const decodeHex = (s: string) => s.replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

/** RFC 2047 encoded words, e.g. =?utf-8?B?...?= in a subject line. */
function decodeHeader(value: string): string {
  const words = /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g;
  if (!words.test(value)) return decodeText(value);
  return value
    .replace(/(\?=)\s+(?==\?)/g, "$1")
    .replace(words, (_, charset: string, kind: string, data: string) =>
      decodeText(kind.toLowerCase() === "b" ? decodeBase64(data) : decodeHex(data.replace(/_/g, " ")), charset.split("*")[0]),
    );
}

function splitPart(raw: string): { headers: Headers; body: string } {
  const gap = raw.indexOf("\n\n");
  const head = gap === -1 ? raw : raw.slice(0, gap);
  const headers: Headers = new Map();
  for (const line of head.replace(/\n[ \t]+/g, " ").split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return { headers, body: gap === -1 ? "" : raw.slice(gap + 2) };
}

function param(header: string, name: string): string | null {
  const m = new RegExp(`${name}\\*?=(?:"([^"]*)"|([^;\\s]+))`, "i").exec(header);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/div|\/tr|\/li)\b[^>]*>/gi, "$&\n"), "text/html");
  doc.querySelectorAll("style,script").forEach((n) => n.remove());
  return doc.body.textContent ?? "";
}

interface Found {
  plain: string[];
  html: string[];
  attachments: EmailAttachment[];
}

function walk(raw: string, found: Found, depth = 0): void {
  const { headers, body } = splitPart(raw);
  const type = headers.get("content-type") ?? "text/plain";
  const disposition = headers.get("content-disposition") ?? "";
  const boundary = param(type, "boundary");

  if (/^multipart\//i.test(type) && boundary && depth < 10) {
    const sections = `\n${body}`.split(`\n--${boundary}`).slice(1);
    for (const s of sections) {
      if (s.startsWith("--")) break;
      walk(s.slice(s.indexOf("\n") + 1), found, depth + 1);
    }
    return;
  }

  const filename = param(disposition, "filename") ?? param(type, "name");
  const encoding = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
  if (filename || /^attachment/i.test(disposition)) {
    const data = encoding === "base64" ? decodeBase64(body) : encoding === "quoted-printable" ? decodeHex(body.replace(/=\n/g, "")) : body;
    const bytes = toBytes(data);
    found.attachments.push({
      name: filename ? decodeHeader(filename) : "unnamed file",
      type: (type.split(";")[0] || "application/octet-stream").trim().toLowerCase(),
      size: bytes.length,
      inline: /^inline/i.test(disposition) || (!disposition && headers.has("content-id")),
      bytes,
    });
    return;
  }
  if (!/^text\//i.test(type)) return;

  const bytes = encoding === "base64" ? decodeBase64(body) : encoding === "quoted-printable" ? decodeHex(body.replace(/=\n/g, "")) : body;
  const text = decodeText(bytes, param(type, "charset") ?? "utf-8");
  (/^text\/html/i.test(type) ? found.html : found.plain).push(text);
}

export async function parseEml(file: File): Promise<ParsedEmail> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = "";
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...Array.from(bytes.subarray(i, i + 0x8000)));
  raw = raw.replace(/\r\n/g, "\n");

  const { headers } = splitPart(raw);
  if (!headers.has("from") && !headers.has("subject")) throw new Error("This file is not a saved email");

  const found: Found = { plain: [], html: [], attachments: [] };
  walk(raw, found);
  const text = found.plain.join("\n").trim() || found.html.map(htmlToText).join("\n").trim();

  const header = (name: string) => decodeHeader(headers.get(name) ?? "");
  const from = header("from");
  const date = new Date(headers.get("date") ?? "");

  return {
    subject: header("subject") || "(no subject)",
    from,
    fromAddress: (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase(),
    to: header("to"),
    date: Number.isNaN(date.getTime()) ? null : date,
    body: text.replace(/\n{3,}/g, "\n\n"),
    attachments: found.attachments,
  };
}
