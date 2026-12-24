import { expect, it } from "vitest";
import { si } from "../../apps/web/src/lib/si";
import { keys } from "../../scripts/i18n-keys.mjs";
import { code128 } from "../../apps/web/src/components/receipt";

const INTERNAL = new Set(["ADJUST_IN", "deriveBits", "Idempotency-Key header is required"]);
it("every text on screen has Sinhala", () => { expect(keys().filter((k) => !INTERNAL.has(k) && !si[k])).toEqual([]); });
it("encodes a Code 128 barcode", () => {
  // Start B, data, checksum, stop: 11 modules each, 13 for stop.
  const w = code128("MAIN-000001"); expect([...w].reduce((s, x) => s + Number(x), 0)).toBe(11 * 13 + 13);
});
