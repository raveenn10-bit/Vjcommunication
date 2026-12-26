import { formatLKR } from "@vj/domain";
import type { Product } from "../pages/pos";
import { fitBarcode, LABELS, MODULE, type LabelSize } from "./barcode";
import type { Sheet } from "./printers";

export interface Look { size: LabelSize; price: boolean; shop: boolean; si: boolean }
/** The same label as pages/labels.tsx, drawn for direct printing. 16 points to a millimetre, so every bar edge falls exactly on a dot of a 203 dpi label printer. */
export async function labelSheet(p: Pick<Product, "nameEn" | "nameSi" | "priceMinor">, code: string, look: Look, shop: string, copies: number): Promise<Sheet> {
  const { w, h } = LABELS[look.size], S = 16, big = w === 40, fit = fitBarcode(code, w)!, face = getComputedStyle(document.body).fontFamily, name = (look.si && p.nameSi) || p.nameEn;
  await Promise.all([400, 500, 600, 700].map((k) => document.fonts.load(`${k} 40px ${face}`, name + shop + code).catch(() => {})));
  const canvas = document.createElement("canvas"); canvas.width = w * S; canvas.height = h * S; const g = canvas.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w * S, h * S); g.fillStyle = "#000"; g.textAlign = "center"; g.textBaseline = "middle";
  const line = (x: string, top: number, size: number, weight: number) => {
    g.font = `${weight} ${size * S}px ${face}`; let s = x; const room = (w - 2) * S;
    if (g.measureText(s).width > room) { const cut = [...new Intl.Segmenter("si").segment(x)].map((k) => k.segment); while (cut.length && g.measureText(`${cut.join("")}…`).width > room) cut.pop(); s = `${cut.join("")}…`; }
    g.fillText(s, (w * S) / 2, (top + (size * 1.15) / 2) * S);
  };
  const pad = big ? 0.8 : 0.5, title = big ? 2.5 : 2, num = big ? 2.2 : 1.8, cash = big ? 3 : 2.3; let y = pad;
  if (big && look.shop) { line(shop, y, 2, 600); y += 2.3; } line(name, y, title, 500); y += title * 1.15 + 0.4;
  let foot = h - pad; if (look.price) { foot -= cash * 1.15; line(`Rs. ${formatLKR(p.priceMinor)}`, foot, cash, 700); } foot -= num * 1.15; line(code, foot, num, 500);
  let x = Math.round((w - fit.width) / 2 / 0.125) * 0.125; [...fit.bars].forEach((e, k) => { const wide = Number(e) * MODULE; if (k % 2 === 0) g.fillRect(x * S, Math.round(y * S), wide * S, Math.round((foot - 0.2 - y) * S)); x += wide; });
  return { canvas, w, h, copies };
}
