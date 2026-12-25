import { useSyncExternalStore } from "react";
import { store } from "./api";

/** Keyboard shortcuts. They are kept on the device, because keyboards differ from one till to the next. */
export const SHORTCUTS = [
  { id: "sell", label: "Open the Sell page", key: "F1", pos: false },
  { id: "search", label: "Search or scan", key: "F2", pos: true },
  { id: "qty", label: "Quantity of the last item", key: "F3", pos: true },
  { id: "customer", label: "Choose customer", key: "F4", pos: true },
  { id: "hold", label: "Hold or open held bills", key: "F6", pos: true },
  { id: "clear", label: "New bill", key: "F7", pos: true },
  { id: "discount", label: "Bill discount", key: "F8", pos: true },
  { id: "pay", label: "Pay, then complete the sale", key: "F9", pos: true },
  { id: "reprint", label: "Print the last bill again", key: "F10", pos: true },
  { id: "lock", label: "Lock the screen", key: "F12", pos: false },
  { id: "bills", label: "Open Bills", key: "", pos: false },
  { id: "products", label: "Open Products", key: "", pos: false },
  { id: "stock", label: "Open Stock", key: "", pos: false },
  { id: "shifts", label: "Open Shifts and cash", key: "", pos: false },
] as const;
export type ShortcutId = (typeof SHORTCUTS)[number]["id"];
type Keys = Record<ShortcutId, string>;
const NAME = "vj_keys", first = Object.fromEntries(SHORTCUTS.map((s) => [s.id, s.key])) as Keys;
const read = (): Keys => { try { return { ...first, ...JSON.parse(store.get(NAME) ?? "{}") }; } catch { return first; } };
let keys = read(); const heard = new Set<() => void>();
const save = (k: Keys) => { keys = k; store.set(NAME, k === first ? null : JSON.stringify(k)); for (const f of heard) f(); };
export const useKeys = () => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => keys);
export const resetKeys = () => save(first);
/** One key does one job: giving it to an action takes it away from the other. */
export const setKey = (id: ShortcutId, key: string) => save({ ...Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, key && v === key ? "" : v])), [id]: key } as Keys);

const ALONE = /^(F([1-9]|1[0-9]|2[0-4])|Insert|Home|End|PageUp|PageDown|Pause|ScrollLock)$/, KEEP = /^Ctrl\+(Shift\+)?[ACVXZYWTNR]$/;
/** "F9", "Ctrl+B", "Alt+1". Letters come from the key's position, so a Sinhala keyboard layout gives the same result. */
export function keyName(e: KeyboardEvent): string {
  if (/^(Control|Alt|AltGraph|Shift|Meta|Fn|FnLock)$/.test(e.key)) return "";
  const letter = /^(?:Key|Digit)(.)$/.exec(e.code)?.[1], base = letter ?? e.key;
  return `${e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${base}`;
}
/** Plain letters and digits belong to typing and the scanner; a few combinations belong to the browser. */
export const usable = (name: string) => ALONE.test(name.replace(/^Shift\+/, "")) || (/^(Ctrl\+|Alt\+)/.test(name) && !KEEP.test(name) && /[A-Z0-9]$|F\d+$/.test(name));
export const pressed = (e: KeyboardEvent): ShortcutId | null => { const n = keyName(e); return n && usable(n) ? ((Object.entries(keys).find(([, v]) => v === n)?.[0] as ShortcutId) ?? null) : null; };
