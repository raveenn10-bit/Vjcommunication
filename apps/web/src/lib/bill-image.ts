import { formatLKR } from "@vj/domain";
import { METHOD, type Sale } from "../components/receipt";
import { mode } from "./api";
import { code128 } from "./barcode";
import { si } from "./si";

/**
 * The same bill as components/receipt.tsx, drawn as a picture to send by WhatsApp. It is made in the browser, so no bill ever gets a public web address.
 * Keep the two in step. A canvas is used because Safari cannot turn a piece of the page into a picture.
 */
export async function billImage(s: Sale): Promise<File> {
  const out = await draw(s), blob = await new Promise<Blob>((ok, no) => out.toBlob((b) => (b ? ok(b) : no(new Error("Something went wrong"))), "image/png"));
  return new File([blob], `${mode.demo ? "DEMO-" : ""}${s.invoiceNo}.png`, { type: "image/png" });
}
/** The bill for a thermal printer: the same width and text size as the printed receipt, 16 points to a millimetre, which is two for each dot of a 203 dpi printer. */
export async function billSheet(s: Sale, copy: boolean): Promise<{ canvas: HTMLCanvasElement; w: number; h: number }> {
  const page = s.receipt.paper === "58" ? 48 : 72, canvas = await draw(s, { page, text: s.receipt.paper === "58" ? 43 : 64, copy });
  return { canvas, w: page, h: Math.max(Math.round((canvas.height / canvas.width) * page * 10) / 10, page + 1) };
}
async function draw(s: Sale, paper?: { page: number; text: number; copy: boolean }): Promise<HTMLCanvasElement> {
  const c = s.receipt, i = s.identity, t = (x: string) => (c.language === "si" ? si[x] ?? x : x), face = getComputedStyle(document.body).fontFamily;
  const F = 30, mm = paper ? F / ((s.receipt.fontSize * 25.4) / 96) : 0, W = paper ? paper.page * mm : 900, M = paper ? ((paper.page - paper.text) / 2) * mm : 64, LH = 1.4, L = M, R = W - M, nameOf = (x: { nameEn: string; nameSi: string }) => (c.language === "si" && x.nameSi) || x.nameEn;
  const words = [i.businessName, i.branchName, i.address, t("Total"), ...s.items.map(nameOf)].join(" "); await Promise.all([400, 700].map((w) => document.fonts.load(`${w} ${F}px ${face}`, words).catch(() => {})));
  const src = c.showLogo && i.logoAssetId ? await (async () => { const p = new Image(); p.src = `/api/v1/assets/${i.logoAssetId}`; await p.decode(); return p; })().catch(() => null) : null;
  const pen = document.createElement("canvas").getContext("2d")!, ops: ((g: CanvasRenderingContext2D) => void)[] = []; let y = paper ? 2 * mm : 48;
  const set = (g: CanvasRenderingContext2D, size: number, bold: boolean) => { g.font = `${bold ? 700 : 400} ${size}px ${face}`; g.fillStyle = "#000"; };
  const wrap = (x: string, width: number, size = F, bold = false) => { set(pen, size, bold); const rows: string[] = []; for (const para of x.split("\n")) { let row = ""; for (const w of para.split(" ")) { const next = row ? `${row} ${w}` : w; if (row && pen.measureText(next).width > width) { rows.push(row); row = w; } else row = next; } rows.push(row); } return rows; };
  const put = (x: string, at: number, line: number, align: CanvasTextAlign, size = F, bold = false) => ops.push((g) => { set(g, size, bold); g.textAlign = align; g.fillText(x, at, line + size); });
  const block = (x: string, size = F, bold = false, align: "center" | "left" = "center") => { for (const r of wrap(x, R - L, size, bold)) { put(r, align === "center" ? W / 2 : L, y, align, size, bold); y += size * LH; } };
  const rule = () => { const at = (y += 14); ops.push((g) => { g.strokeStyle = "#000"; g.lineWidth = 2; g.setLineDash([10, 7]); g.beginPath(); g.moveTo(L, at); g.lineTo(R, at); g.stroke(); g.setLineDash([]); }); y += 16; };
  const pair = (k: string, v: string, size = F, bold = false) => { set(pen, size, bold); const room = R - L - pen.measureText(v).width - 24; put(v, R, y, "right", size, bold); for (const r of wrap(k, room, size, bold)) { put(r, L, y, "left", size, bold); y += size * LH; } y += 4; };

  if (src) { const k = Math.min(270 / src.width, 230 / src.height), w = Math.round(src.width * k * 2), h = Math.round(src.height * k * 2), pic = document.createElement("canvas"); pic.width = w; pic.height = h; const g = pic.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(src, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h), a = d.data; for (let n = 0; n < a.length; n += 4) a[n] = a[n + 1] = a[n + 2] = 0.2126 * a[n]! + 0.7152 * a[n + 1]! + 0.0722 * a[n + 2]!; g.putImageData(d, 0, 0);
    const at = y, x = c.align === "center" ? (W - w / 2) / 2 : L; ops.push((q) => q.drawImage(pic, x, at, w / 2, h / 2)); y += h / 2 + 10; }
  block(i.businessName, 40, true, c.align); for (const x of [i.legalName, i.branchName, c.showAddress && i.address, c.showPhone && i.phone, c.headerText]) if (x) block(x, F, false, c.align);
  if (mode.demo) { const at = y + 6; ops.push((g) => { g.strokeStyle = "#000"; g.lineWidth = 2; g.strokeRect(L, at, R - L, 54); }); put(`DEMO - ${t("NOT A REAL BILL")}`, W / 2, at + 9, "center", F, true); y += 66; }
  if (paper?.copy) block(`*** ${t("COPY")} ***`, F, true);
  rule(); pair(t("Bill no"), s.invoiceNo); pair(t("Date"), new Date(s.committedAt).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "short", timeStyle: "short" }));
  if (c.showCashier) pair(t("Cashier"), i.cashier); if (c.showCustomer && i.customer) pair(t("Customer"), i.customer);
  rule(); pair(t("Item"), t("Amount"), F, true);
  for (const x of s.items) { pair(nameOf(x), formatLKR(x.grossMinor)); if (c.showSku) block(x.sku, 25, false, "left"); block(`${x.quantity} ${x.unitLabel} x ${formatLKR(x.priceMinor)}`, F, false, "left"); y += 8; }
  rule(); if (s.discountMinor > 0 || s.taxMinor > 0) pair(t("Subtotal"), formatLKR(s.subtotalMinor)); if (s.discountMinor > 0) pair(t("Discount"), `-${formatLKR(s.discountMinor)}`);
  if (s.tax.enabled) pair(`${s.tax.name} ${s.tax.rateBp / 100}%${s.tax.inclusive ? ` (${t("included")})` : ""}`, formatLKR(s.taxMinor));
  pair(`${t("Total")} LKR`, formatLKR(s.totalMinor), 38, true); rule();
  for (const p of s.payments) { pair(t(p.method === "cash" ? "Cash received" : METHOD[p.method]!), formatLKR(p.tenderedMinor ?? p.appliedMinor)); if (p.method === "cash") pair(t("Change"), formatLKR(p.changeMinor ?? 0)); if (p.reference) pair(t("Reference"), p.reference); }
  for (const r of s.returns) { rule(); pair(t("Return"), r.returnNo); for (const x of r.items) pair(`${nameOf(x)} x ${x.quantity}`, `-${formatLKR(x.refundMinor)}`); }
  const scale = paper ? 16 / mm : 0;
  if (c.showBarcode) { y += 20; const bars = [...code128(s.invoiceNo)].map(Number), sum = bars.reduce((a, b) => a + b, 0), dot = 2 / (scale || 1), one = paper ? Math.max(1, Math.floor((Math.min(paper.text, 60) * mm) / sum / dot)) * dot : Math.max(2, Math.floor(620 / sum)), at = y; let x = paper ? Math.round((W - one * sum) / 2 / dot) * dot : Math.round((W - one * sum) / 2); bars.forEach((w, k) => { const from = x; if (k % 2 === 0) ops.push((g) => { g.fillStyle = "#000"; g.fillRect(from, at, w * one, 110); }); x += w * one; }); y += 118; block(s.invoiceNo); }
  if (c.footerText) { y += 10; block(c.footerText); } y += paper ? 4 * mm : 44;

  // Phones refuse very large pictures, so an unusually long bill is drawn a little smaller.
  const zoom = scale ? (y * scale > 30_000 ? scale / 2 : scale) : Math.min(1.3, 15_000 / y, Math.sqrt(15_000_000 / (W * y))), out = document.createElement("canvas"); out.width = Math.round(W * zoom); out.height = Math.round(y * zoom);
  const g = out.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height); g.scale(zoom, zoom); g.imageSmoothingQuality = "high"; for (const o of ops) o(g);
  return out;
}
