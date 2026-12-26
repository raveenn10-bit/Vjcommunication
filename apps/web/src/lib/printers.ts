import { useSyncExternalStore } from "react";
import { api, store } from "./api";

/**
 * Printing straight to a chosen printer through QZ Tray, a free program on the computer. A browser alone cannot see or choose printers.
 * The choice belongs to the computer, so it is kept on the device. Without it, or when the program is closed, the normal print window opens.
 */
export type Job = "bill" | "label";
export interface Sheet { canvas: HTMLCanvasElement; w: number; h: number; copies?: number }
type Chosen = Record<Job, string>;
const NAME = "vj_printers", none: Chosen = { bill: "", label: "" };
const read = (): Chosen => { try { return { ...none, ...JSON.parse(store.get(NAME) ?? "{}") }; } catch { return none; } };
let chosen = read(); const heard = new Set<() => void>();
export const usePrinters = () => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => chosen);
export const setPrinter = (job: Job, name: string) => { chosen = { ...chosen, [job]: name }; store.set(NAME, chosen.bill || chosen.label ? JSON.stringify(chosen) : null); for (const f of heard) f(); };

const load = async () => {
  const qz = (await import("qz-tray")).default;
  qz.security.setCertificatePromise((ok: (x: string) => void, no: (e: unknown) => void) => { fetch("/api/v1/print/certificate", { credentials: "same-origin" }).then((r) => (r.ok ? r.text().then(ok) : no(new Error("Direct printing is not set up yet")))).catch(no); });
  qz.security.setSignatureAlgorithm("SHA512");
  qz.security.setSignaturePromise((hash: string) => (ok: (x: string) => void, no: (e: unknown) => void) => { api<{ signature: string }>("POST", "/print/sign", { hash }).then((r) => ok(r.data.signature), no); });
  return qz;
};
const within = <T,>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);
let opening: Promise<void> | null = null;
async function connect(ms: number) {
  const qz = await load(); if (qz.websocket.isActive()) return qz;
  opening ??= (qz.websocket.connect({ host: "localhost", retries: 0 }) as Promise<void>).finally(() => { opening = null; });
  await within(ms, opening); return qz;
}
/** Opens the connection early, so the first bill does not wait for it. */
export const warmUp = () => { if (chosen.bill || chosen.label) void connect(15_000).catch(() => {}); };
/** Windows' own "printers" that only make files. */
const VIRTUAL = /\bPDF\b|XPS|OneNote|\bFax\b|AnyDesk|Send To|TeamViewer/i;
// The shop has an Xprinter XP-Q833L for bills and an XP-470B for labels. Windows often lists a bill printer by its driver's name, such as "XP-80C".
const LABEL = /\d{3}B\b|label|barcode|\bTSC\b|zebra|\bZDesigner/i, BILL = /Q\d{3}|\b(XP|POS|ZJ|RP)-?\s?(58|80)|\b(58|80)\s?mm|receipt|\bTM-/i;
export const looksLike = (name: string): Job | null => (VIRTUAL.test(name) ? null : LABEL.test(name) ? "label" : BILL.test(name) ? "bill" : null);
let found: string[] | null = null;
export const useFound = () => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => found);
/** Lists the computer's printers and, for a job that has none yet, picks the one printer that is clearly made for it. */
export async function findPrinters(): Promise<string[]> {
  const qz = await connect(30_000), all = (await qz.printers.find()) as string[];
  found = all.filter((n) => !VIRTUAL.test(n)).sort((a, b) => a.localeCompare(b));
  for (const job of ["bill", "label"] as const) { const fit = found.filter((n) => looksLike(n) === job); if (!chosen[job] && fit.length === 1) setPrinter(job, fit[0]!); }
  for (const f of heard) f(); return found;
}

/** Prints and returns true, or returns false when the print window should open instead. */
export async function printDirect(job: Job, sheets: () => Promise<Sheet[]> | Sheet[]): Promise<boolean> {
  const name = chosen[job]; if (!name) return false;
  try {
    const qz = await connect(4000), byPage = new Map<string, Sheet[]>(); for (const s of await sheets()) byPage.set(`${s.w}x${s.h}`, [...(byPage.get(`${s.w}x${s.h}`) ?? []), s]);
    for (const list of byPage.values()) {
      const config = qz.configs.create(name, { units: "mm", size: { width: list[0]!.w, height: list[0]!.h }, margins: 0, colorType: "blackwhite", interpolation: "nearest-neighbor", scaleContent: true, jobName: job === "bill" ? "VJ POS bill" : "VJ POS labels" });
      const pages = list.flatMap((s) => { const data = s.canvas.toDataURL("image/png").split(",")[1]!; return Array.from({ length: s.copies ?? 1 }, () => ({ type: "pixel", format: "image", flavor: "base64", data })); });
      for (let i = 0; i < pages.length; i += 100) await qz.print(config, pages.slice(i, i + 100));
    }
    return true;
  } catch (e) { console.error("Direct printing failed", e); dispatchEvent(new CustomEvent("vj-notice", { detail: { text: "Could not reach the printer directly. Choose this printer in the print window:", name } })); return false; }
}
