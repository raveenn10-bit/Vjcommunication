import { formatLKR } from "@vj/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Barcode, Plus, Printer, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { PrinterNote } from "../components/printers";
import { printNode } from "../components/receipt";
import { Alert, Badge, Button, Check, Dialog, Empty, Loading, Page, Pick, Text, useGet, useToast } from "../components/ui";
import { fitBarcode, LABELS, MODULE, type LabelSize } from "../lib/barcode";
import { api, get, qs, store, useAction } from "../lib/api";
import { labelSheet, type Look } from "../lib/label-image";
import { printDirect } from "../lib/printers";
import { useMe, useSession } from "../lib/session";
import type { Product } from "./pos";

/** Print engines paint every dot that a bar touches. Trimming 0.015 mm from each side stops bars from growing by a dot. */
const TRIM = 0.015;
/**
 * One label, drawn in millimetres. Every bar edge sits on a whole dot of a 203 dpi printer (0.125 mm).
 * The drawing starts at the label's own edge and is a whole number of CSS pixels wide, because browsers
 * round element positions to pixels, and that would move bars between dots and make them too thin to scan.
 */
function Label({ p, code, look, shop }: { p: Product; code: string | undefined; look: Look; shop: string }) {
  const { w, h } = LABELS[look.size], big = w === 40, fit = code ? fitBarcode(code, w) : null;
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
interface Row { p: Product; n: string; code: string | undefined }
const newest = (p: Product) => p.barcodes.at(-1);
export function Labels() {
  const { t, lang, branchId, can } = useSession(), me = useMe(), qc = useQueryClient(), toast = useToast(), from = useLocation().state as { items?: { id: string; n: number }[] } | null, b = branchId || me.branches[0]!.id, manage = can("catalog.manage", "");
  const [look, setLook] = useState<Look>({ size: store.get("vj_label") === "40x20" ? "40x20" : "30x15", price: true, shop: true, si: false }), [rows, setRows] = useState<Row[]>([]), [q, setQ] = useState(""), [cat, setCat] = useState(""), [ask, setAsk] = useState(false);
  const { w, h } = LABELS[look.size], cats = useGet<{ id: string; name: string; active: number }[]>("categories", "/categories"), listing = !!q.trim() || !!cat;
  const base = { branchId: b, kind: "STOCK", categoryId: cat === "all" ? "" : cat }, found = useGet<Product[]>("products", `/products${qs({ ...base, q, limit: cat ? 100 : 6 })}`, listing);
  useEffect(() => { let on = true; if (from?.items) void Promise.all(from.items.map(async (i) => { const p = await get<Product>(`/products/${i.id}?branchId=${b}`); return { p, n: String(i.n), code: newest(p) }; })).then((r) => on && setRows(r)).catch(() => {}); return () => { on = false; }; }, [from, b]);
  const join = (list: Product[]) => setRows((r) => { const have = new Set(r.map((x) => x.p.id)); return [...r, ...list.filter((p) => p.kind === "STOCK" && !have.has(p.id)).map((p) => ({ p, n: "1", code: newest(p) }))]; });
  const scan = useAction(async () => { const code = q.trim(); if (!code) return; const p = await get<Product>(`/products/barcode/${encodeURIComponent(code)}?branchId=${b}`).catch(() => found.data?.[0]); if (!p) throw new Error("No products found"); join([p]); setQ(""); });
  const addAll = useAction(async () => {
    const all: Product[] = []; let cursor = "";
    do { const r = await api<Product[]>("GET", `/products${qs({ ...base, q, limit: 200, cursor })}`); all.push(...r.data); cursor = r.meta?.nextCursor ?? ""; } while (cursor && all.length < 1000);
    join(all);
  });
  const make = useAction(async (_k, ids: string[], mode: "missing" | "new") => {
    const codes = (await api<Record<string, string>>("POST", "/products/barcodes", { productIds: ids, mode })).data, want = new Set(ids);
    setRows((r) => r.map((x) => { const code = want.has(x.p.id) ? codes[x.p.id] : undefined; return code ? { ...x, code, p: { ...x.p, barcodes: [...x.p.barcodes.filter((k) => k !== code), code] } } : x; }));
    setAsk(false); void qc.invalidateQueries({ queryKey: ["products"] });
  });
  const ready = rows.filter((r) => Number(r.n) > 0 && r.code && fitBarcode(r.code, w)), total = ready.reduce((n, r) => n + Number(r.n), 0), shop = me.business.displayName, none = rows.filter((r) => !r.code).map((r) => r.p.id), nameOf = (p: Product) => (lang === "si" && p.nameSi) || p.nameEn, chosen = new Set(rows.map((r) => r.p.id));
  const print = useAction(async () => { if (await printDirect("label", () => Promise.all(ready.map((r) => labelSheet(r.p, r.code!, look, shop, Number(r.n)))))) return toast(t("Sent to the printer")); await printNode(<>{ready.flatMap((r) => Array.from({ length: Number(r.n) }, (_, k) => <Label key={r.p.id + k} p={r.p} code={r.code} look={look} shop={shop} />))}</>, { w, h }); });
  const up = (id: string, o: Partial<Row>) => setRows((r) => r.map((x) => (x.p.id === id ? { ...x, ...o } : x)));
  return <Page title={t("Barcode labels")} actions={<Button kind="primary" busy={print.busy} disabled={!total || total > 1000} onClick={() => print.run()}><Printer className="size-4" aria-hidden />{t("Print")} ({total})</Button>}>
    <Alert error={scan.error ?? addAll.error ?? make.error ?? print.error} />{total > 1000 && <Alert>{t("Print up to 1,000 labels at a time")}</Alert>}
    <section className="panel grid gap-4 p-4 md:grid-cols-2">
      <Pick label={t("Choose by category")} value={cat} onValue={setCat}><option value="">{t("Choose")}</option><option value="all">{t("All categories")}</option>{cats.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Pick>
      <Text type="search" label={t("Scan or search a product to add")} value={q} onValue={setQ} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void scan.run(); } }} />
      {listing && <div className="rounded-lg border border-line md:col-span-2">{found.isPending ? <Loading /> : !found.data?.length ? <Empty>{t("No products found")}</Empty> : <><div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-2 pl-3"><span className="text-mute">{t("Tap a product to add it")}</span><Button kind="primary" busy={addAll.busy} onClick={() => addAll.run()}><Plus className="size-4" aria-hidden />{t("Add all of these")}</Button></div>
        <ul className="max-h-72 overflow-y-auto">{found.data.map((p) => <li key={p.id}><button type="button" disabled={chosen.has(p.id)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left hover:bg-canvas disabled:opacity-60" onClick={() => join([p])}><span>{nameOf(p)} <span className="num text-mute">{p.sku}</span></span>{chosen.has(p.id) ? <Badge tone="good">{t("Added")}</Badge> : !p.barcodes.length && <Badge tone="warn">{t("No barcode yet")}</Badge>}</button></li>)}</ul></>}</div>}
      <Pick label={t("Label size")} value={look.size} onValue={(v) => { setLook({ ...look, size: v as LabelSize }); store.set("vj_label", v); }}>{Object.entries(LABELS).map(([k, l]) => <option key={k} value={k}>{l.w} x {l.h} mm</option>)}</Pick>
      <div className="flex flex-wrap items-end gap-x-6"><Check label={t("Show the price")} checked={look.price} onChange={(price) => setLook({ ...look, price })} />{w === 40 && <Check label={t("Show the shop name")} checked={look.shop} onChange={(s) => setLook({ ...look, shop: s })} />}<Check label={t("Use Sinhala names")} checked={look.si} onChange={(s) => setLook({ ...look, si: s })} /></div>
      <div className="md:col-span-2"><PrinterNote job="label">{t("In the print window choose the label printer, the same label size, margins None and scale 100%.")}</PrinterNote><p className="text-mute">{t("Printed size is smaller than this preview")}.</p></div></section>
    <section className="panel">{!rows.length ? <Empty>{t("Choose a category or search a product, then choose how many labels to print")}</Empty> : <div className="flex flex-wrap items-center gap-2 border-b border-line p-3"><span className="mr-auto font-semibold">{rows.length} {t("products chosen")}</span>
      {manage && !!none.length && <Button kind="primary" busy={make.busy} onClick={() => make.run(none, "missing")}><Barcode className="size-4" aria-hidden />{t("Create missing barcodes")} ({none.length})</Button>}{manage && <Button onClick={() => setAsk(true)}><Barcode className="size-4" aria-hidden />{t("New barcodes for all")}</Button>}
      <Button onClick={() => setRows(rows.map((r) => ({ ...r, n: String(Math.min(r.p.stockQty ?? 0, 9999)) })))}>{t("One label for each in stock")}</Button><Button kind="quiet" onClick={() => setRows([])}>{t("Clear list")}</Button></div>}
      <ul>{rows.map((r) => { const ok = r.code && fitBarcode(r.code, w); return <li key={r.p.id} className="m-rise flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line p-4 last:border-0">
      <div className="grid shrink-0 place-content-center overflow-hidden rounded border border-line bg-white" style={{ width: `${w * 1.7}mm`, height: `${h * 1.7}mm` }}>{ok ? <div style={{ zoom: 1.7 }}><Label p={r.p} code={r.code} look={look} shop={shop} /></div> : <p className="p-2 text-center text-[13px] text-bad">{t(r.code ? "This barcode is too long for this label" : "No barcode yet")}</p>}</div>
      <div className="grid min-w-32 flex-1 justify-items-start gap-2"><div><p className="font-medium">{nameOf(r.p)}</p><p className="num text-mute">{r.p.sku} · {formatLKR(r.p.priceMinor)}</p></div>
        {r.p.barcodes.length > 1 && <select aria-label={`${t("Barcode to print")}: ${r.p.nameEn}`} className="field num !w-auto max-w-full" value={r.code} onChange={(e) => up(r.p.id, { code: e.target.value })}>{r.p.barcodes.map((k) => <option key={k}>{k}</option>)}</select>}
        {manage && <Button busy={make.busy} onClick={() => make.run([r.p.id], r.code ? "new" : "missing")}>{t(r.code ? "New barcode" : "Create barcode")}</Button>}</div>
      <div className="flex items-end gap-1"><Text wrap="w-24" inputMode="numeric" label={t("Labels")} value={r.n} onValue={(v) => up(r.p.id, { n: v.replace(/\D/g, "").slice(0, 4) })} /><Button kind="quiet" className="!px-3" aria-label={`${t("Remove")}: ${r.p.nameEn}`} onClick={() => setRows(rows.filter((x) => x.p.id !== r.p.id))}><Trash2 className="size-4" /></Button></div></li>; })}</ul></section>
    {ask && <Dialog title={t("New barcodes for all")} onClose={() => setAsk(false)} foot={<><Button onClick={() => setAsk(false)}>{t("Back")}</Button><Button kind="primary" busy={make.busy} onClick={() => make.run(rows.map((r) => r.p.id), "new")}>{t("Make new barcodes")} ({rows.length})</Button></>}><div className="grid gap-3"><Alert error={make.error} /><p>{t("Every product in the list gets its own new barcode, different from all others.")}</p><p className="text-mute">{t("Old barcodes still scan, so goods that already have a label keep working.")}</p></div></Dialog>}</Page>;
}
