import type { ReceiptConfig } from "@vj/contracts";
import { formatLKR } from "@vj/domain";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { si } from "../lib/si";

export interface Sale {
  id: string; branchId: string; invoiceNo: string; committedAt: string; customerId: string | null; subtotalMinor: number; discountMinor: number; taxMinor: number; totalMinor: number; returnedMinor: number; returnStatus: string; customerBalanceMinor: number | null;
  identity: { businessName: string; legalName: string; logoAssetId: string | null; branchName: string; address: string; phone: string; cashier: string; customer: string | null }; receipt: ReceiptConfig; tax: { enabled: boolean; name: string; rateBp: number; inclusive: boolean };
  items: { id: string; sku: string; nameEn: string; nameSi: string; unitLabel: string; quantity: number; priceMinor: number; listMinor: number; grossMinor: number; discountMinor: number; netMinor: number; returnedQty: number; kind: string; cogsMinor?: number | null }[];
  payments: { method: string; appliedMinor: number; tenderedMinor: number | null; changeMinor: number | null; reference: string }[];
  returns: { id: string; returnNo: string; reason: string; totalMinor: number; createdAt: string; refunds: { method: string; amountMinor: number }[]; items: { nameEn: string; nameSi: string; quantity: number; refundMinor: number }[] }[];
}
export const METHOD: Record<string, string> = { cash: "Cash", card: "Card", bank: "Bank transfer", credit: "Credit" };
const WIDTH = { "58": "48mm", "80": "72mm", A4: "180mm" } as const;

// Code 128 element widths for values 0-106.
const C128 = "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(" ");
export function code128(text: string) {
  const v = [104, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  if (v.some((x) => x < 0 || x > 104)) throw new RangeError("unsupported character");
  v.push(v.reduce((s, x, i) => s + x * Math.max(i, 1), 0) % 103, 106);
  return v.map((x) => C128[x]).join("");
}
function Barcode({ text }: { text: string }) {
  let x = 10; const bars = [...code128(text)].map((w, k) => { const r = k % 2 === 0 ? <rect key={k} x={x} width={+w} height={40} y={0} /> : null; x += +w; return r; });
  return <svg viewBox={`0 0 ${x + 10} 40`} preserveAspectRatio="none" role="img" aria-label={text} style={{ width: "100%", maxWidth: "60mm", height: "11mm", margin: "0 auto", display: "block" }} shapeRendering="crispEdges">{bars}</svg>;
}

export function Receipt({ sale: s, copy }: { sale: Sale; copy?: boolean }) {
  const c = s.receipt, i = s.identity, t = (x: string) => (c.language === "si" ? si[x] ?? x : x), a4 = c.paper === "A4";
  const Row = ({ k, v, big }: { k: string; v: string; big?: boolean }) => <div className="keep" style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: big ? 700 : 400, fontSize: big ? c.fontSize + 3 : undefined }}><span>{k}</span><span style={{ whiteSpace: "nowrap" }}>{v}</span></div>;
  return <article className="receipt" lang={c.language} style={{ width: WIDTH[c.paper], fontSize: c.fontSize, lineHeight: 1.35, display: "grid", gap: c.lineGap, padding: a4 ? 0 : "2mm 0", margin: "0 auto" }}>
    <header style={{ textAlign: c.align }}>
      {c.showLogo && i.logoAssetId && <img src={`/api/v1/assets/${i.logoAssetId}`} alt="" style={{ maxHeight: "18mm", maxWidth: "60%", display: "inline-block", filter: "grayscale(1)" }} />}
      <div style={{ fontWeight: 700, fontSize: c.fontSize + 4 }}>{i.businessName}</div>
      {i.legalName && <div>{i.legalName}</div>}<div>{i.branchName}</div>
      {c.showAddress && i.address && <div>{i.address}</div>}{c.showPhone && i.phone && <div>{i.phone}</div>}
      {c.headerText && <div style={{ whiteSpace: "pre-line" }}>{c.headerText}</div>}
    </header>
    {copy && <div style={{ textAlign: "center", fontWeight: 700 }}>*** {t("COPY")} ***</div>}<hr />
    <Row k={t("Bill no")} v={s.invoiceNo} /><Row k={t("Date")} v={new Date(s.committedAt).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "short", timeStyle: "short" })} />
    {c.showCashier && <Row k={t("Cashier")} v={i.cashier} />}{c.showCustomer && i.customer && <Row k={t("Customer")} v={i.customer} />}<hr />
    <table style={{ width: "100%", borderCollapse: "collapse" }}><thead><tr style={{ textAlign: "left" }}><th>{t("Item")}</th><th style={{ textAlign: "right", whiteSpace: "nowrap" }}>{t("Amount")}</th></tr></thead><tbody>
      {s.items.map((x) => <tr key={x.id} style={{ verticalAlign: "top" }}><td style={{ paddingBottom: c.lineGap }}><div>{(c.language === "si" && x.nameSi) || x.nameEn}</div>{c.showSku && <div style={{ fontSize: c.fontSize - 2 }}>{x.sku}</div>}<div>{x.quantity} {x.unitLabel} x {formatLKR(x.priceMinor)}</div></td><td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{formatLKR(x.grossMinor)}</td></tr>)}
    </tbody></table><hr />
    {(s.discountMinor > 0 || s.taxMinor > 0) && <Row k={t("Subtotal")} v={formatLKR(s.subtotalMinor)} />}
    {s.discountMinor > 0 && <Row k={t("Discount")} v={`-${formatLKR(s.discountMinor)}`} />}
    {s.tax.enabled && <Row k={`${s.tax.name} ${s.tax.rateBp / 100}%${s.tax.inclusive ? ` (${t("included")})` : ""}`} v={formatLKR(s.taxMinor)} />}
    <Row k={`${t("Total")} LKR`} v={formatLKR(s.totalMinor)} big /><hr />
    {s.payments.map((p) => <div key={p.method}><Row k={t(p.method === "cash" ? "Cash received" : METHOD[p.method]!)} v={formatLKR(p.tenderedMinor ?? p.appliedMinor)} />{p.method === "cash" && <Row k={t("Change")} v={formatLKR(p.changeMinor ?? 0)} />}{p.reference && <Row k={t("Reference")} v={p.reference} />}</div>)}
    {s.returns.map((r) => <div key={r.id}><hr /><Row k={t("Return")} v={r.returnNo} />{r.items.map((x, k) => <Row key={k} k={`${(c.language === "si" && x.nameSi) || x.nameEn} x ${x.quantity}`} v={`-${formatLKR(x.refundMinor)}`} />)}</div>)}
    <footer style={{ textAlign: "center", marginTop: 8 }} className="keep">{c.showBarcode && <><Barcode text={s.invoiceNo} /><div>{s.invoiceNo}</div></>}{c.footerText && <div style={{ whiteSpace: "pre-line", marginTop: 4 }}>{c.footerText}</div>}</footer>
  </article>;
}
/** Prints only this node. Thermal paper gets a page exactly as long as the receipt. */
export async function printNode(node: React.ReactNode, paper: ReceiptConfig["paper"]) {
  const host = document.getElementById("print-root")!, root = createRoot(host), style = document.createElement("style");
  try {
    host.style.cssText = "display:block;position:absolute;left:-9999px;top:0"; flushSync(() => root.render(node)); await document.fonts.ready;
    await Promise.all([...host.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    const mm = Math.ceil((host.getBoundingClientRect().height * 25.4) / 96) + 6;
    style.textContent = paper === "A4" ? "@page{size:A4;margin:14mm}" : `@page{size:${paper}mm ${Math.max(mm, +paper + 1)}mm;margin:0}`;
    document.head.appendChild(style); host.style.cssText = ""; window.print();
  } finally { host.style.cssText = ""; root.unmount(); style.remove(); }
}
export const printSale = (s: Sale, copy = false) => printNode(<Receipt sale={s} copy={copy} />, s.receipt.paper);
