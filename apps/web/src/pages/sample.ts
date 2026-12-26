import type { ReceiptConfig } from "@vj/contracts";
import type { Sale } from "../components/receipt";
import type { useMe } from "../lib/session";

/** An invented bill for previews and test prints. */
export const sample = (me: ReturnType<typeof useMe>, receipt: ReceiptConfig): Sale => ({ id: "sample", branchId: "", invoiceNo: "SAMPLE-000123", committedAt: "2026-01-15T06:30:00Z", customerId: null, subtotalMinor: 53000, discountMinor: 3000, taxMinor: 0, totalMinor: 50000, returnedMinor: 0, returnStatus: "NONE", customerBalanceMinor: null, tax: { enabled: false, name: "", rateBp: 0, inclusive: true }, receipt,
  identity: { businessName: me.business.displayName, legalName: "", logoAssetId: me.business.logoAssetId, branchName: me.branches[0]?.name ?? "", address: "Sample address", phone: "000 000 0000", cashier: "Sample cashier", customer: "Sample customer" },
  items: [{ id: "1", sku: "SAMPLE-1", nameEn: "Exercise Book 120 Pages with a long name", nameSi: "අභ්‍යාස පොත පිටු 120", unitLabel: "pcs", quantity: 2, priceMinor: 18000, listMinor: 18000, grossMinor: 36000, discountMinor: 0, netMinor: 36000, returnedQty: 0, kind: "STOCK" }, { id: "2", sku: "SAMPLE-2", nameEn: "Photocopy A4", nameSi: "ඡායා පිටපත් A4", unitLabel: "page", quantity: 17, priceMinor: 1000, listMinor: 1000, grossMinor: 17000, discountMinor: 0, netMinor: 17000, returnedQty: 0, kind: "SERVICE" }],
  payments: [{ method: "cash", appliedMinor: 50000, tenderedMinor: 100000, changeMinor: 50000, reference: "" }], returns: [] });
