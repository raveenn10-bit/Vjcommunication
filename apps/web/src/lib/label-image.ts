import { formatLKR } from "@vj/domain";
import type { Product } from "../pages/pos";
import { fitBarcode, LABELS, type LabelSize } from "./barcode";
import type { Sheet } from "./printers";

export interface Look { size: LabelSize; price: boolean; shop: boolean; si: boolean }
/** Largest letters in mm for each line. Everything is heavy, because a thermal printer breaks thin strokes. */
export const TEXT = { "30x15": { pad: 0.5, shop: 0, code: 2, name: 2.4, cash: 2.9 }, "40x20": { pad: 0.7, shop: 2.7, code: 2.4, name: 3, cash: 3.7 } } as const;
export const HEAVY = 800;
let pen: CanvasRenderingContext2D | null = null;
/** Letters as large as the line allows. Long names get smaller, down to 70%, before they are cut. */
export function fitText(text: string, max: number, w: number): number {
  pen ??= document.createElement("canvas").getContext("2d")!; pen.font = `${HEAVY} 100px ${getComputedStyle(document.body).fontFamily}`;
  const wide = pen.measureText(text).width / 100; return Math.max(max * 0.7, Math.min(max, (w - 2.2) / wide));
}
/** The same label as pages/labels.tsx, drawn for direct printing. 16 points to a millimetre, so every bar edge falls exactly on a dot of a 203 dpi label printer. */
export async function labelSheet(p: Pick<Product, "nameEn" | "nameSi" | "priceMinor">, code: string, look: Look, shop: string, copies: number): Promise<Sheet> {
  const { w, h } = LABELS[look.size], S = 16, at = TEXT[look.size], fit = fitBarcode(code, w)!, face = getComputedStyle(document.body).fontFamily, name = (look.si && p.nameSi) || p.nameEn;
  await Promise.all([document.fonts.load(`${HEAVY} 40px ${face}`, name + shop + code).catch(() => {})]);
  const canvas = document.createElement("canvas"); canvas.width = w * S; canvas.height = h * S; const g = canvas.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w * S, h * S); g.fillStyle = "#000"; g.textAlign = "center"; g.textBaseline = "middle";
  const line = (x: string, top: number, size: number) => {
    g.font = `${HEAVY} ${size * S}px ${face}`; let s = x; const room = (w - 2) * S;
    if (g.measureText(s).width > room) { const cut = [...new Intl.Segmenter("si").segment(x)].map((k) => k.segment); while (cut.length && g.measureText(`${cut.join("")}…`).width > room) cut.pop(); s = `${cut.join("")}…`; }
    g.fillText(s, (w * S) / 2, (top + (size * 1.15) / 2) * S);
  };
  let y: number = at.pad, foot = h - at.pad;
  if (at.shop && look.shop) { const s = fitText(shop, at.shop, w); line(shop, y, s); y += s * 1.15; } y += 0.3;
  if (look.price) { foot -= at.cash * 1.15; line(`Rs. ${formatLKR(p.priceMinor)}`, foot, at.cash); }
  const title = fitText(name, at.name, w); foot -= title * 1.15; line(name, foot, title); foot -= at.code * 1.15; line(code, foot, at.code);
  let x = Math.round((w - fit.width) / 2 / 0.125) * 0.125; [...fit.bars].forEach((e, k) => { const wide = Number(e) * fit.unit; if (k % 2 === 0) g.fillRect(x * S, Math.round(y * S), wide * S, Math.round((foot - 0.2 - y) * S)); x += wide; });
  return { canvas, w, h, copies };
}
