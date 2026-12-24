/** Pure business rules. All money is integer LKR cents ("minor"); all quantities are integer base units. */

export const assertInt = (n: number, name = "value") => {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${name} must be a safe integer`);
  return n;
};
/** Half-up division of non-negative integers without floating point. */
export const mulDivRound = (a: number, b: number, d: number): number => {
  assertInt(a); assertInt(b); assertInt(d);
  if (a < 0 || b < 0 || d <= 0) throw new RangeError("mulDivRound needs non-negative operands");
  return Number((BigInt(a) * BigInt(b) * 2n + BigInt(d)) / (2n * BigInt(d)));
};

/** Split `amount` across `weights` exactly, by largest remainder; ties go to the earlier line. */
export function allocate(amount: number, weights: number[]): number[] {
  assertInt(amount, "amount");
  const total = weights.reduce((s, w) => s + assertInt(w), 0);
  if (amount < 0 || weights.some((w) => w < 0)) throw new RangeError("negative allocation");
  if (amount === 0) return weights.map(() => 0);
  if (amount > total) throw new RangeError("allocation exceeds total");
  const T = BigInt(total);
  const parts = weights.map((w, i) => {
    const p = BigInt(amount) * BigInt(w);
    return { i, q: Number(p / T), r: p % T };
  });
  let left = amount - parts.reduce((s, p) => s + p.q, 0);
  for (const p of [...parts].sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1))) {
    if (left === 0) break;
    p.q++; left--;
  }
  return parts.map((p) => p.q);
}

export interface TaxPolicy { enabled: boolean; name: string; rateBp: number; inclusive: boolean }
export const NO_TAX: TaxPolicy = { enabled: false, name: "", rateBp: 0, inclusive: true };

export interface PriceLine { quantity: number; unitMinor: number; lineDiscountMinor: number; taxable: boolean }
export interface PricedLine { grossMinor: number; discountMinor: number; taxMinor: number; netMinor: number }
export interface Priced { lines: PricedLine[]; subtotalMinor: number; discountMinor: number; taxMinor: number; totalMinor: number }

/** netMinor is what the customer pays for the line, tax included. Tax rounds half-up per line. */
export function priceCart(lines: PriceLine[], billDiscountMinor: number, tax: TaxPolicy): Priced {
  assertInt(billDiscountMinor, "billDiscountMinor");
  const pre = lines.map((l) => {
    if (assertInt(l.quantity) <= 0 || assertInt(l.unitMinor) < 0) throw new RangeError("invalid line");
    const gross = assertInt(l.quantity * l.unitMinor, "line total");
    if (assertInt(l.lineDiscountMinor) < 0 || l.lineDiscountMinor > gross) throw new RangeError("discount exceeds line");
    return { gross, after: gross - l.lineDiscountMinor };
  });
  const alloc = allocate(billDiscountMinor, pre.map((p) => p.after));
  const out = pre.map((p, i): PricedLine => {
    const base = p.after - alloc[i]!;
    let taxMinor = 0, netMinor = base;
    if (tax.enabled && lines[i]!.taxable && tax.rateBp > 0) {
      if (tax.inclusive) taxMinor = base - mulDivRound(base, 10000, 10000 + tax.rateBp);
      else { taxMinor = mulDivRound(base, tax.rateBp, 10000); netMinor = base + taxMinor; }
    }
    return { grossMinor: p.gross, discountMinor: p.gross - base, taxMinor, netMinor };
  });
  const sum = (k: keyof PricedLine) => assertInt(out.reduce((s, l) => s + l[k], 0), "total");
  return { lines: out, subtotalMinor: sum("grossMinor"), discountMinor: sum("discountMinor"), taxMinor: sum("taxMinor"), totalMinor: sum("netMinor") };
}

/** Amount for returning `qty` more after `priorQty`, so that a full return always sums exactly to the original. */
export const prorate = (amount: number, lineQty: number, priorQty: number, qty: number): number => {
  if (qty <= 0 || priorQty < 0 || priorQty + qty > lineQty) throw new RangeError("return exceeds sold quantity");
  return mulDivRound(amount, priorQty + qty, lineQty) - mulDivRound(amount, priorQty, lineQty);
};

export interface LedgerRow { signedMinor: number; date: string; dueDate?: string | null; saleId?: string | null }
export interface Aging { current: number; d30: number; d60: number; d90: number; total: number }
/** Payments settle the oldest debt first. Returns what is still open per debit, oldest first. */
export function openDebits(rows: LedgerRow[]) {
  let credit = -rows.filter((r) => r.signedMinor < 0).reduce((s, r) => s + r.signedMinor, 0);
  return rows.filter((r) => r.signedMinor > 0).sort((a, b) => a.date.localeCompare(b.date)).map((r) => {
    const used = Math.min(credit, r.signedMinor); credit -= used;
    return { ...r, openMinor: r.signedMinor - used };
  }).filter((r) => r.openMinor > 0);
}
const dayNo = (d: string) => Math.floor(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86400000);
export function aging(rows: LedgerRow[], today: string): Aging {
  const a: Aging = { current: 0, d30: 0, d60: 0, d90: 0, total: 0 };
  for (const r of openDebits(rows)) {
    const days = dayNo(today) - dayNo(r.dueDate ?? r.date);
    a[days <= 30 ? "current" : days <= 60 ? "d30" : days <= 90 ? "d60" : "d90"] += r.openMinor;
    a.total += r.openMinor;
  }
  return a;
}

/** Sri Lanka has no daylight saving, so the business day is a fixed +05:30 shift. */
export const businessDate = (d = new Date()) => new Date(d.getTime() + 19800000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export const formatLKR = (minor: number) => {
  const s = Math.abs(minor), whole = Math.floor(s / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${minor < 0 ? "-" : ""}${whole}.${String(s % 100).padStart(2, "0")}`;
};
/** Parses "1,250.5" to 125050. Returns null when it is not a valid amount with at most two decimals. */
export const parseLKR = (text: string): number | null => {
  const m = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(text.replace(/[,\s]/g, ""));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
};
export const normalizeBarcode = (s: string) => s.replace(/[\s-]/g, "").toUpperCase();
export const normalizePhone = (s: string) => {
  const d = s.replace(/\D/g, "");
  return d.startsWith("94") && d.length === 11 ? `0${d.slice(2)}` : d;
};

export const PERMISSIONS = {
  "sales.create": "Create sales", "sales.read": "View all sales in the branch", "sales.reprint": "Reprint receipts",
  "sales.discount": "Give discounts within the role limit", "sales.override_price": "Change a selling price on a bill",
  "returns.approve": "Approve returns and refunds", "inventory.read": "View stock", "inventory.adjust": "Adjust stock and post purchases",
  "catalog.manage": "Add and edit products", "cost.read": "See cost prices and stock value", "profit.read": "See profit",
  "customers.manage": "Add and edit customers", "credit.manage": "Set credit limits", "credit.collect": "Collect credit payments",
  "expenses.manage": "Record expenses", "cash.close": "Close any shift in the branch", "reports.read": "View reports",
  "staff.manage": "Manage staff and roles", "settings.manage": "Change settings and branches", "audit.read": "View activity history",
  "backup.export": "Export backups",
} as const;
export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];
export const MANAGER_PERMISSIONS: Permission[] = ["sales.create", "sales.read", "sales.reprint", "sales.discount", "sales.override_price", "returns.approve",
  "inventory.read", "inventory.adjust", "catalog.manage", "customers.manage", "credit.collect", "expenses.manage", "cash.close", "reports.read"];
export const CASHIER_PERMISSIONS: Permission[] = ["sales.create", "sales.reprint", "inventory.read", "customers.manage"];

/** RFC 4180 parser; keeps every value as text so leading zeros survive. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (q) throw new SyntaxError("Unclosed quote in CSV");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
/** Text that a spreadsheet could run as a formula gets a leading apostrophe. Plain numbers stay as they are. */
export const csvCell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
