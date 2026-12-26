import { looksLike } from "../../apps/web/src/lib/printers";
import { expect, it } from "vitest";
import { si } from "../../apps/web/src/lib/si";
import { keys } from "../../scripts/i18n-keys.mjs";
import { code128, ean13, fitBarcode, isEan13 } from "../../apps/web/src/lib/barcode";

const INTERNAL = new Set(["timeout", "sign", "LLLLLL", "ADJUST_IN", "deriveBits", "Idempotency-Key header is required"]);
it("every text on screen has Sinhala", () => { expect(keys().filter((k) => !INTERNAL.has(k) && !si[k])).toEqual([]); });
it("tells the shop's bill printer from its label printer", () => { expect(["XP-Q833L", "XP-80C", "XP-80", "POS-80C", "Xprinter XP-470B", "XP-470B (Copy 1)", "XP-365B", "Microsoft Print to PDF", "HP LaserJet 1020"].map(looksLike)).toEqual(["bill", "bill", "bill", "bill", "label", "label", "label", null, null]); });
it("encodes a Code 128 barcode", () => {
  // Start B, data, checksum, stop: 11 modules each, 13 for stop.
  const w = code128("MAIN-000001"); expect([...w].reduce((s, x) => s + Number(x), 0)).toBe(11 * 13 + 13);
});
it("fits EAN-13 and shop barcodes on both labels and refuses codes that would be too thin", () => {
  expect([isEan13("4006381333931"), isEan13("4006381333930")]).toEqual([true, false]);
  expect([...ean13("4006381333931")].reduce((s, x) => s + Number(x), 0)).toBe(95);
  for (const w of [30, 40]) for (const c of ["4006381333931", "20000001"]) expect(fitBarcode(c, w), `${c} ${w}`).not.toBeNull();
  expect([fitBarcode("20000001", 40)?.unit, fitBarcode("20000001", 30)?.unit, fitBarcode("4006381333931", 40)?.unit]).toEqual([0.375, 0.25, 0.25]);
  expect([fitBarcode("ABC-1234567890", 30), fitBarcode("ABC-1234567890", 40)]).toEqual([null, null]);
});
