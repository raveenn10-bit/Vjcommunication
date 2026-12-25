import { z } from "zod";
import { ALL_PERMISSIONS, type Permission } from "@vj/domain";

// Workers and the site CSP both forbid eval, so Zod must not probe for it.
z.config({ jitless: true });

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().max(max);
const name = (max = 120) => z.string().trim().min(1).max(max);
const money = z.number().int().min(0).max(99_999_999_999);
const qty = z.number().int().min(1).max(1_000_000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s), "Invalid date");
const phone = text(20).regex(/^[\d+\s()-]*$/, "Digits only");
const version = z.number().int().min(1);

export const LoginInput = z.object({ login: name(60), password: z.string().min(1).max(200) });
export const newPassword = z.string().min(10, "Use at least 10 characters").max(200);
const pin = z.string().regex(/^\d{4}$/, "Enter 4 digits");
export const PinInput = z.object({ pin: pin.refine((p) => !/^(\d)\1{3}$/.test(p) && !["1234", "4321", "0123"].includes(p), "This PIN is too easy to guess"), password: z.string().max(200).default("") });
export const ConfirmInput = z.object({ password: z.string().min(1).max(200) });
export const PinLoginInput = z.object({ userId: id, pin });
export const PasswordInput = z.object({ currentPassword: z.string().min(1).max(200), newPassword });

export const BranchInput = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,8}$/, "1-8 letters or numbers"), name: name(), address: text(200).default(""), phone: phone.default(""), active: z.boolean().default(true) });
export const CategoryInput = z.object({ name: name(80), active: z.boolean().default(true) });

export const ProductInput = z.object({
  sku: name(40).transform((s) => s.toUpperCase()), nameEn: name(160), nameSi: text(160).default(""), kind: z.enum(["STOCK", "SERVICE"]), categoryId: id.nullable().default(null),
  baseUnit: name(20).default("pcs"), sellingMinor: money, defaultCostMinor: money.nullable().default(null), taxable: z.boolean().default(true),
  active: z.boolean().default(true), minQty: z.number().int().min(0).max(1_000_000).default(0),
  barcodes: z.array(name(48)).max(30).default([]),
  units: z.array(z.object({ id: id.optional(), label: name(20), multiplier: z.number().int().min(2).max(100_000), sellingMinor: money })).max(5).default([]),
});
export const ProductPatch = ProductInput.omit({ kind: true }).extend({ version });
export const BarcodesInput = z.object({ productIds: z.array(id).min(1).max(1000), mode: z.enum(["missing", "new"]) });
export const BranchPriceInput = z.object({ priceMinor: money.nullable() });

export const AdjustmentInput = z.object({ branchId: id, productId: id, kind: z.enum(["OPENING", "ADJUST_IN", "ADJUST_OUT", "DAMAGE"]), quantity: qty, unitCostMinor: money.nullable().default(null), reason: name(200) });
export const SupplierInput = z.object({ name: name(), phone: phone.default(""), address: text(200).default(""), active: z.boolean().default(true) });
export const PurchaseInput = z.object({ branchId: id, supplierId: id, supplierRef: text(60).default(""), receiptDate: date, items: z.array(z.object({ productId: id, quantity: qty, lineTotalMinor: money })).min(1).max(100) });
export const ImportPreviewInput = z.object({ csv: z.string().min(1).max(1_500_000) });

export const CustomerInput = z.object({ name: name(), phone: phone.default(""), address: text(200).default(""), creditLimitMinor: money.optional(), active: z.boolean().default(true) });

export const CartItem = z.object({ productId: id, unitId: id.nullable().default(null), quantity: qty, lineDiscountMinor: money.default(0), overridePriceMinor: money.nullable().default(null), overrideReason: text(120).default("") });
export const QuoteInput = z.object({ branchId: id, items: z.array(CartItem).min(1).max(150), billDiscountMinor: money.default(0) });
export const SaleInput = QuoteInput.extend({
  customerId: id.nullable().default(null), quoteVersion: z.string().min(1).max(80), expectedTotalMinor: money, dueDate: date.nullable().default(null), heldBillId: id.nullable().default(null),
  payments: z.array(z.object({ method: z.enum(["cash", "card", "bank", "credit"]), appliedMinor: money, tenderedMinor: money.nullable().default(null), reference: text(40).default("") })).min(1).max(4),
}).superRefine((s, c) => {
  if (new Set(s.payments.map((p) => p.method)).size !== s.payments.length) c.addIssue({ code: "custom", path: ["payments"], message: "Use each payment method once" });
  s.payments.forEach((p, i) => {
    // The shop must never store a card number, so long digit runs are rejected outright.
    if (/\d{12,}/.test(p.reference.replace(/[\s-]/g, ""))) c.addIssue({ code: "custom", path: ["payments", i, "reference"], message: "Enter the slip number only, never the card number" });
  });
});
export const HeldInput = z.object({ branchId: id, customerId: id.nullable().default(null), label: text(60).default(""), cart: z.array(CartItem).min(1).max(150), billDiscountMinor: money.default(0) });
export const ReturnInput = z.object({ reason: name(200), refundMethod: z.enum(["cash", "card", "bank"]).default("cash"), reference: text(40).default(""), items: z.array(z.object({ saleItemId: id, quantity: qty, restock: z.boolean() })).min(1).max(150) });
export const SettlementInput = z.object({ branchId: id, amountMinor: money.min(1), method: z.enum(["cash", "card", "bank"]), reference: text(40).default("") });
export const ExpenseInput = z.object({ branchId: id, category: name(60), amountMinor: money.min(1), expenseDate: date, fromDrawer: z.boolean().default(false), note: text(200).default("") });
export const OpenSessionInput = z.object({ branchId: id, openingFloatMinor: money });
export const CashMoveInput = z.object({ kind: z.enum(["CASH_IN", "CASH_OUT"]), amountMinor: money.min(1), reason: name(200) });
export const CloseSessionInput = z.object({ declaredMinor: money, notes: text(300).default("") });
export const ReasonInput = z.object({ reason: name(200) });

export const StaffInput = z.object({ login: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, "3-40 letters, numbers, dot or dash"), displayName: name(80), password: newPassword });
export const StaffPatch = z.object({ displayName: name(80).optional(), active: z.boolean().optional(), password: newPassword.optional() });
export const SetupInput = StaffInput.extend({ token: z.string().min(20).max(100) });
export const RolesInput = z.object({ businessRoleId: id.nullable(), branches: z.array(z.object({ branchId: id, roleId: id })).max(50) });
const permission = z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]);
export const RoleInput = z.object({ name: name(60), permissions: z.array(permission), maxDiscountBp: z.number().int().min(0).max(10000) });

export const BusinessInput = z.object({
  displayName: name(), legalName: text(120).default(""), locale: z.enum(["en", "si"]), logoAssetId: id.nullable().default(null),
  tax: z.object({ enabled: z.boolean(), name: text(20), rateBp: z.number().int().min(0).max(10000), inclusive: z.boolean() }).refine((t) => !t.enabled || (t.name && t.rateBp > 0), "Enter the tax name and rate"),
  version,
});
export const ReceiptConfig = z.object({
  paper: z.enum(["58", "80", "A4"]), language: z.enum(["en", "si"]), align: z.enum(["left", "center"]), fontSize: z.number().int().min(9).max(16), lineGap: z.number().int().min(0).max(8),
  showLogo: z.boolean(), showAddress: z.boolean(), showPhone: z.boolean(), showCashier: z.boolean(), showCustomer: z.boolean(), showSku: z.boolean(), showBarcode: z.boolean(),
  headerText: text(200), footerText: text(300),
});
export type ReceiptConfig = z.infer<typeof ReceiptConfig>;
export const DEFAULT_RECEIPT: ReceiptConfig = { paper: "80", language: "en", align: "center", fontSize: 12, lineGap: 2, showLogo: true, showAddress: true, showPhone: true, showCashier: true, showCustomer: true, showSku: false, showBarcode: true, headerText: "", footerText: "Thank you!" };
export const TemplateInput = z.object({ config: ReceiptConfig });

export const REPORTS = ["sales-daily", "sales-monthly", "products", "categories", "branches", "staff", "payments", "credit", "stock", "low-stock", "expenses", "closings", "profit"] as const;
export type ReportType = (typeof REPORTS)[number];
export interface ReportData { type: ReportType; columns: { key: string; label: string; kind: "text" | "money" | "int" }[]; rows: Record<string, string | number | null>[]; totals: Record<string, number>; notes: string[]; generatedAt: string }
export type SaleInputT = z.infer<typeof SaleInput>;
export type CartItemT = z.infer<typeof CartItem>;
