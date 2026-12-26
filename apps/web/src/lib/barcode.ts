// Element widths (bar, space, bar, ...) of Code 128 values 0-106.
const C128 = "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(" ");
const START_B = 104, START_C = 105, TO_B = 100, STOP = 106;
/** Code 128 as a string of element widths. Digits are packed in pairs, which nearly halves the width. */
export function code128(text: string): string {
  const v: number[] = [];
  if (/^\d{4,}$/.test(text)) {
    v.push(START_C);
    for (let i = 0; i + 1 < text.length; i += 2) v.push(Number(text.slice(i, i + 2)));
    if (text.length % 2) v.push(TO_B, text.charCodeAt(text.length - 1) - 32);
  } else v.push(START_B, ...[...text].map((c) => c.charCodeAt(0) - 32));
  if (v.some((x) => x < 0 || x > 105)) throw new RangeError("unsupported character");
  v.push(v.reduce((s, x, i) => s + x * Math.max(i, 1), 0) % 103, STOP);
  return v.map((x) => C128[x]).join("");
}
export const isEan13 = (s: string) => /^\d{13}$/.test(s) && [...s].reduce((n, d, i) => n + Number(d) * (i % 2 ? 3 : 1), 0) % 10 === 0;
const L = ["3211", "2221", "2122", "1411", "1132", "1231", "1114", "1312", "1213", "3112"], PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
export function ean13(s: string): string {
  if (!isEan13(s)) throw new RangeError("not an EAN-13");
  const w = (d: string) => L[Number(d)]!, par = PARITY[Number(s[0])]!;
  return "111" + [...s.slice(1, 7)].map((d, i) => (par[i] === "L" ? w(d) : [...w(d)].reverse().join(""))).join("") + "11111" + [...s.slice(7)].map(w).join("") + "111";
}
export const LABELS = { "30x15": { w: 30, h: 15 }, "40x20": { w: 40, h: 20 } } as const;
export type LabelSize = keyof typeof LABELS;
/** One bar unit in mm: three dots on a 203 dpi label printer where the label has room, otherwise two. Thinner bars do not scan reliably, so a code that does not fit is refused. */
const UNITS = [0.375, 0.25];
export function fitBarcode(code: string, widthMm: number): { bars: string; width: number; unit: number } | null {
  let bars: string, quiet = 20;
  if (isEan13(code)) { bars = ean13(code); quiet = 18; } else try { bars = code128(code); } catch { return null; }
  const n = [...bars].reduce((s, x) => s + Number(x), 0), unit = UNITS.find((u) => (n + quiet) * u <= widthMm);
  return unit ? { bars, width: n * unit, unit } : null;
}
