import { formatLKR } from "@vj/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Printer, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { printNode } from "../components/receipt";
import { Alert, Button, Check, Empty, Page, Pick, Text, useGet } from "../components/ui";
import { fitBarcode, LABELS, MODULE, type LabelSize } from "../lib/barcode";
import { api, get, qs, store, useAction } from "../lib/api";
import { useMe, useSession } from "../lib/session";
import type { Product } from "./pos";

/** Print engines paint every dot that a bar touches. Trimming 0.015 mm from each side stops bars from growing by a dot. */
const TRIM = 0.015;
interface Look { size: LabelSize; price: boolean; shop: boolean; si: boolean }
/**
 * One label, drawn in millimetres. Every bar edge sits on a whole dot of a 203 dpi printer (0.125 mm).
 * The drawing starts at the label's own edge and is a whole number of CSS pixels wide, because browsers
 * round element positions to pixels, and that would move bars between dots and make them too thin to scan.
 */
function Label({ p, look, shop }: { p: Product; look: Look; shop: string }) {
  const { w, h } = LABELS[look.size], big = w === 40, code = p.barcodes[0], fit = code ? fitBarcode(code, w) : null;
  if (!code || !fit) return null;
  const line = (size: number, weight = 400) => ({ fontSize: `${size}mm`, lineHeight: 1.15, fontWeight: weight, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }) as const;
  const px = w === 40 ? 160 : 120, wide = (px * 25.4) / 96;
  let x = Math.round((w - fit.width) / 2 / 0.125) * 0.125;
  const bars = [...fit.bars].map((e, k) => { const at = x; x += Number(e) * MODULE; return k % 2 === 0 ? <rect key={k} x={at + TRIM} y={0} width={Number(e) * MODULE - 2 * TRIM} height={10} /> : null; });
  return <div className="label" style={{ width: `${w}mm`, height: `${h}mm`, padding: big ? "0.8mm 0" : "0.5mm 0", display: "flex", flexDirection: "column", alignItems: "flex-start", overflow: "hidden", color: "#000", background: "#fff", breakAfter: "page", breakInside: "avoid", textAlign: "center" }}>
    <div style={{ padding: "0 1mm", width: "100%" }}>{big && look.shop && <div style={line(2, 600)}>{shop}</div>}<div lang={look.si ? "si" : "en"} style={line(big ? 2.5 : 2, 500)}>{(look.si && p.nameSi) || p.nameEn}</div></div>
    <svg viewBox={`0 0 ${wide} 10`} preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={code} style={{ width: px, maxWidth: "none", flex: "1 1 0", minHeight: 0, margin: "0.4mm 0 0.2mm", display: "block" }}>{bars}</svg>
    <div style={{ ...line(big ? 2.2 : 1.8), width: "100%", fontVariantNumeric: "tabular-nums", letterSpacing: "0.2mm" }}>{code}</div>
    {look.price && <div style={{ ...line(big ? 3 : 2.3, 700), width: "100%", fontVariantNumeric: "tabular-nums" }}>Rs. {formatLKR(p.priceMinor)}</div>}
  </div>;
}
export function Labels() {
  const { t, branchId, can } = useSession(), me = useMe(), qc = useQueryClient(), from = useLocation().state as { items?: { id: string; n: number }[] } | null, b = branchId || me.branches[0]!.id;
  const [look, setLook] = useState<Look>({ size: store.get("vj_label") === "40x20" ? "40x20" : "30x15", price: true, shop: true, si: false }), [rows, setRows] = useState<{ p: Product; n: string }[]>([]), [q, setQ] = useState("");
  const { w, h } = LABELS[look.size], found = useGet<Product[]>("products", `/products${qs({ branchId: b, q, kind: "STOCK", limit: 6 })}`, !!q.trim());
  useEffect(() => { let on = true; if (from?.items) void Promise.all(from.items.map(async (i) => ({ p: await get<Product>(`/products/${i.id}?branchId=${b}`), n: String(i.n) }))).then((r) => on && setRows(r)).catch(() => {}); return () => { on = false; }; }, [from, b]);
  const add = (p: Product) => { setQ(""); if (p.kind === "STOCK") setRows((r) => (r.some((x) => x.p.id === p.id) ? r : [...r, { p, n: "1" }])); };
  const scan = useAction(async () => { const code = q.trim(); if (!code) return; const p = await get<Product>(`/products/barcode/${encodeURIComponent(code)}?branchId=${b}`).catch(() => found.data?.[0]); if (!p) throw new Error("No products found"); add(p); });
  const make = useAction(async (_k, id: string) => { await api("POST", `/products/${id}/barcode`, {}); const p = await get<Product>(`/products/${id}?branchId=${b}`); setRows((r) => r.map((x) => (x.p.id === id ? { ...x, p } : x))); void qc.invalidateQueries({ queryKey: ["products"] }); });
  const ready = rows.filter((r) => Number(r.n) > 0 && r.p.barcodes[0] && fitBarcode(r.p.barcodes[0], w)), total = ready.reduce((n, r) => n + Number(r.n), 0), shop = me.business.displayName;
  const print = useAction(() => printNode(<>{ready.flatMap((r) => Array.from({ length: Number(r.n) }, (_, k) => <Label key={r.p.id + k} p={r.p} look={look} shop={shop} />))}</>, { w, h }));
  return <Page title={t("Barcode labels")} actions={<Button kind="primary" busy={print.busy} disabled={!total || total > 1000} onClick={() => print.run()}><Printer className="size-4" aria-hidden />{t("Print")} ({total})</Button>}>
    <Alert error={scan.error ?? make.error ?? print.error} />{total > 1000 && <Alert>{t("Print up to 1,000 labels at a time")}</Alert>}
    <section className="panel grid gap-4 p-4 md:grid-cols-2"><Pick label={t("Label size")} value={look.size} onValue={(v) => { setLook({ ...look, size: v as LabelSize }); store.set("vj_label", v); }}>{Object.entries(LABELS).map(([k, l]) => <option key={k} value={k}>{l.w} x {l.h} mm</option>)}</Pick>
      <div><Text type="search" autoFocus label={t("Scan or search a product to add")} value={q} onValue={setQ} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void scan.run(); } }} />{!!q.trim() && !!found.data?.length && <ul className="mt-1 rounded-lg border border-line">{found.data.map((p) => <li key={p.id}><button type="button" className="min-h-11 w-full px-3 text-left hover:bg-canvas" onClick={() => add(p)}>{p.nameEn} <span className="num text-mute">{p.sku}</span></button></li>)}</ul>}</div>
      <div className="flex flex-wrap gap-x-6 md:col-span-2"><Check label={t("Show the price")} checked={look.price} onChange={(price) => setLook({ ...look, price })} />{w === 40 && <Check label={t("Show the shop name")} checked={look.shop} onChange={(s) => setLook({ ...look, shop: s })} />}<Check label={t("Use Sinhala names")} checked={look.si} onChange={(s) => setLook({ ...look, si: s })} /></div>
      <p className="text-mute md:col-span-2">{t("In the print window choose the label printer, the same label size, margins None and scale 100%.")} {t("Printed size is smaller than this preview")}.</p></section>
    <section className="panel">{!rows.length && <Empty>{t("Scan or search a product, then choose how many labels to print")}</Empty>}<ul>{rows.map((r, k) => { const code = r.p.barcodes[0], ok = code && fitBarcode(code, w); return <li key={r.p.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line p-4 last:border-0">
      <div className="grid shrink-0 place-content-center overflow-hidden rounded border border-line bg-white" style={{ width: `${w * 1.7}mm`, height: `${h * 1.7}mm` }}>{ok ? <div style={{ zoom: 1.7 }}><Label p={r.p} look={look} shop={shop} /></div> : <p className="p-2 text-center text-[13px] text-bad">{t(code ? "This barcode is too long for this label" : "No barcode yet")}</p>}</div>
      <div className="min-w-32 flex-1"><p className="font-medium">{r.p.nameEn}</p><p className="num text-mute">{r.p.sku} · {formatLKR(r.p.priceMinor)}</p>{!code && can("catalog.manage", "") && <Button className="mt-2" busy={make.busy} onClick={() => make.run(r.p.id)}>{t("Create barcode")}</Button>}</div>
      <div className="flex items-end gap-1"><Text wrap="w-24" inputMode="numeric" label={t("Labels")} value={r.n} onValue={(v) => setRows(rows.map((x, i) => (i === k ? { ...x, n: v.replace(/\D/g, "").slice(0, 4) } : x)))} /><Button kind="quiet" className="!px-3" aria-label={`${t("Remove")}: ${r.p.nameEn}`} onClick={() => setRows(rows.filter((_, i) => i !== k))}><Trash2 className="size-4" /></Button></div></li>; })}</ul></section></Page>;
}
