import { describe, expect, it } from "vitest";
import { aging, allocate, businessDate, csvCell, formatLKR, normalizeBarcode, NO_TAX, openDebits, parseCsv, parseLKR, priceCart, prorate } from "@vj/domain";

const line = (quantity: number, unitMinor: number, lineDiscountMinor = 0) => ({ quantity, unitMinor, lineDiscountMinor, taxable: true });
describe("money", () => {
  it("allocates a discount exactly with a stable tie-break", () => {
    expect(allocate(100, [1, 1, 1].map((x) => x * 100))).toEqual([34, 33, 33]);
    for (let n = 0; n < 300; n++) { const w = [n * 7 + 1, n * 13 + 5, 999]; expect(allocate(n, w).reduce((a, b) => a + b)).toBe(n); }
    expect(() => allocate(11, [5, 5])).toThrow();
  });
  it("prices with line and bill discounts", () => {
    const p = priceCart([line(2, 5000, 500), line(5, 1000)], 1000, NO_TAX);
    expect([p.subtotalMinor, p.discountMinor, p.totalMinor]).toEqual([15000, 1500, 13500]);
    expect(p.lines.reduce((s, l) => s + l.netMinor, 0)).toBe(p.totalMinor);
    expect(() => priceCart([line(1, 100, 101)], 0, NO_TAX)).toThrow();
  });
  it("handles inclusive and exclusive tax", () => {
    const t = { enabled: true, name: "VAT", rateBp: 1800 };
    expect(priceCart([line(1, 11800)], 0, { ...t, inclusive: true })).toMatchObject({ taxMinor: 1800, totalMinor: 11800 });
    expect(priceCart([line(1, 10000)], 0, { ...t, inclusive: false })).toMatchObject({ taxMinor: 1800, totalMinor: 11800 });
  });
  it("prorates partial returns to the exact original", () => {
    for (const total of [100, 101, 9999]) { let s = 0; for (let k = 0; k < 7; k++) s += prorate(total, 7, k, 1); expect(s).toBe(total); }
    expect(() => prorate(100, 2, 1, 2)).toThrow();
  });
  it("parses and formats LKR", () => {
    expect([parseLKR("1,250.5"), parseLKR("0.05"), parseLKR("1.005"), parseLKR("-1"), parseLKR("")]).toEqual([125050, 5, null, null, null]);
    expect([formatLKR(123456789), formatLKR(-5)]).toEqual(["1,234,567.89", "-0.05"]);
  });
});
describe("credit, dates and CSV", () => {
  it("clears the oldest debt first", () => {
    const rows = [{ signedMinor: 100, date: "2026-01-01" }, { signedMinor: 200, date: "2026-03-01" }, { signedMinor: -150, date: "2026-03-05" }];
    expect(openDebits(rows).map((r) => r.openMinor)).toEqual([150]);
    expect(aging(rows, "2026-04-15")).toMatchObject({ d30: 150, total: 150 });
  });
  it("uses the Colombo day", () => { expect(businessDate(new Date("2026-12-24T18:29:59Z"))).toBe("2026-12-24"); expect(businessDate(new Date("2026-12-24T18:30:00Z"))).toBe("2026-12-25"); });
  it("keeps leading zeros and quotes, and disarms formulas", () => {
    expect(parseCsv('a,b\r\n"001, x","he said ""hi"""\n')).toEqual([["a", "b"], ["001, x", 'he said "hi"']]);
    expect(normalizeBarcode("0-12 345")).toBe("012345");
    expect([csvCell("=1+1"), csvCell("@x"), csvCell(-5), csvCell("a,b")]).toEqual(["'=1+1", "'@x", "-5", '"a,b"']);
  });
});
