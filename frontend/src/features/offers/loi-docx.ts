import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";

import { formatDate } from "@/lib/utils";

import type { LoiPayload } from "./api";

const SPRUCE = "1F5448";
const BRASS = "A8782A";
const GREY = "6B6F66";

const FONT = "Georgia";

function address(loi: LoiPayload): string {
  const p = loi.property;
  return p ? [p.address_line, p.city, p.state, p.postal_code].filter(Boolean).join(", ") : "";
}

function propertyName(loi: LoiPayload): string {
  const p = loi.property;
  return p ? p.name || p.address_line : loi.opportunity_title;
}

/** Values available to a Word template as {merge_fields}; each LOI paragraph is also exposed by its key. */
export function loiMergeData(loi: LoiPayload): Record<string, unknown> {
  const data: Record<string, unknown> = {
    date: formatDate(loi.generated_at, "MMMM d, yyyy"),
    buyer: loi.buyer_entity ?? "Buyer",
    seller: loi.seller_name ?? "Seller",
    property_name: propertyName(loi),
    property_address: address(loi),
    deal: loi.opportunity_title,
    version: loi.version,
    terms: loi.paragraphs.map((p, i) => ({ number: i + 1, heading: p.heading, text: p.text })),
  };
  for (const p of loi.paragraphs) data[p.key] = p.text;
  return data;
}

export const MERGE_FIELD_HELP = [
  "{date}",
  "{buyer}",
  "{seller}",
  "{property_name}",
  "{property_address}",
  "{deal}",
  "{price}",
  "{earnest_money}",
  "{feasibility}",
  "{closing}",
  "{#terms}{number}. {heading}: {text}{/terms}",
];

const run = (text: string, o: { bold?: boolean; size?: number; color?: string; italics?: boolean; allCaps?: boolean } = {}) =>
  new TextRun({ text, font: FONT, size: o.size ?? 22, bold: o.bold, color: o.color, italics: o.italics, allCaps: o.allCaps });

const LOGO_W = 267;
const LOGO_H = 43;

/** The EquitiFy Assets logo as a PNG for a white page: the site's light-on-dark SVG, recoloured dark. */
async function logoPng(): Promise<Uint8Array | null> {
  try {
    const res = await fetch("/brand/equitify-assets.svg");
    if (!res.ok) return null;
    const svg = (await res.text()).replace(/#FBFBFB/gi, `#${SPRUCE}`);
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    await img.decode();
    const scale = 4; // sharp when printed
    const canvas = document.createElement("canvas");
    canvas.width = LOGO_W * scale;
    canvas.height = LOGO_H * scale;
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(img.src);
    const png = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
    return png ? new Uint8Array(await png.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** Branded EquitiFy letter of intent as a .docx file. */
export async function buildLoiDocx(loi: LoiPayload): Promise<Blob> {
  const logo = await logoPng();
  const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const hair = { style: BorderStyle.SINGLE, size: 4, color: "D8D2C2" };

  const termsTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: hair, bottom: hair, left: none, right: none, insideHorizontal: hair, insideVertical: none },
    rows: loi.paragraphs.map(
      (p, i) =>
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 30, type: WidthType.PERCENTAGE },
              margins: { top: 100, bottom: 100, left: 60, right: 120 },
              children: [new Paragraph({ children: [run(`${i + 1}. ${p.heading}`, { bold: true, size: 21 })] })],
            }),
            new TableCell({
              width: { size: 70, type: WidthType.PERCENTAGE },
              margins: { top: 100, bottom: 100, left: 120, right: 60 },
              children: p.text.split("\n").map((line) => new Paragraph({ children: [run(line, { size: 21 })] })),
            }),
          ],
        }),
    ),
  });

  const sign = (who: string, name: string | null) =>
    new TableCell({
      borders: { top: none, bottom: none, left: none, right: none },
      width: { size: 50, type: WidthType.PERCENTAGE },
      margins: { right: 400 },
      children: [
        new Paragraph({ spacing: { before: 600 }, children: [run(who.toUpperCase(), { size: 16, color: GREY })] }),
        new Paragraph({
          spacing: { before: 700 },
          border: { top: { style: BorderStyle.SINGLE, size: 6, color: "1C231F", space: 4 } },
          children: [run("Signature / date", { size: 16, color: GREY })],
        }),
        new Paragraph({ children: [run(name ?? "", { size: 18 })] }),
      ],
    });

  const doc = new Document({
    creator: "EquitiFy Assets",
    title: `Letter of intent - ${propertyName(loi)}`,
    sections: [
      {
        properties: { page: { margin: { top: 1000, bottom: 1000, left: 1300, right: 1300 } } },
        children: [
          new Paragraph({
            spacing: { after: 40 },
            children: logo
              ? [new ImageRun({ type: "png", data: logo, transformation: { width: 200, height: Math.round((200 * LOGO_H) / LOGO_W) } })]
              : [run("EquitiFy", { bold: true, size: 40, color: SPRUCE }), run("  Assets", { size: 24, color: BRASS })],
          }),
          new Paragraph({
            spacing: { after: 360 },
            border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: BRASS, space: 6 } },
            children: [],
          }),
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [run(formatDate(loi.generated_at, "MMMM d, yyyy"), { color: GREY })],
          }),
          new Paragraph({ spacing: { before: 120 }, children: [run("LETTER OF INTENT", { size: 16, color: GREY, bold: true })] }),
          new Paragraph({ spacing: { before: 40 }, children: [run(propertyName(loi), { bold: true, size: 32 })] }),
          new Paragraph({ spacing: { after: 280 }, children: [run(address(loi), { color: GREY })] }),
          new Paragraph({
            spacing: { after: 280, line: 320 },
            children: [
              run(
                `${loi.buyer_entity ?? "Buyer"} ("Buyer") submits this letter of intent to ${loi.seller_name ?? "Seller"} ("Seller") for the purchase of the property described below on the following terms.`,
              ),
            ],
          }),
          termsTable,
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
            rows: [new TableRow({ children: [sign("Buyer", loi.buyer_entity), sign("Seller", loi.seller_name)] })],
          }),
          new Paragraph({
            spacing: { before: 500 },
            children: [run(`Offer v${loi.version}${loi.status ? ` - ${loi.status}` : ""}`, { size: 16, color: GREY })],
          }),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}

/** Fills a user-supplied .docx template (with {merge_fields}) from the LOI terms. */
export async function fillLoiTemplate(template: File, loi: LoiPayload): Promise<Blob> {
  const zip = new PizZip(await template.arrayBuffer());
  const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true, nullGetter: () => "" });
  doc.render(loiMergeData(loi));
  return doc.getZip().generate({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function loiFilename(loi: LoiPayload): string {
  const slug = propertyName(loi).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || "property";
  return `LOI-${slug}-v${loi.version}.docx`;
}
