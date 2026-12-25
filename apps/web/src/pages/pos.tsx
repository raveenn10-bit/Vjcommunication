import type { CartItemT } from "@vj/contracts";
import { formatLKR, parseLKR, priceCart } from "@vj/domain";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check as Tick, Minus, PauseCircle, Pencil, Plus, Printer, RotateCcw, Tag, Trash2, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { billText, WhatsApp } from "../components/actions";
import { METHOD, printSale, type Sale } from "../components/receipt";
import { Alert, Badge, Button, Check, cx, Dialog, Empty, Failed, Loading, Money, MoneyText, Text, useGet, useToast, when } from "../components/ui";
import { api, ApiFail, get, mode, newKey, qs, useAction } from "../lib/api";
import { draft } from "../lib/draft";
import { pressed, useKeys, type ShortcutId } from "../lib/shortcuts";
import { useSession } from "../lib/session";
import { CustomerForm, type Customer } from "./customers";
import { OpenShift } from "./cash";

export interface Product { id: string; sku: string; nameEn: string; nameSi: string; kind: "STOCK" | "SERVICE"; categoryId: string | null; categoryName: string | null; baseUnit: string; priceMinor: number; sellingMinor: number; branchPriceMinor: number | null; defaultCostMinor?: number | null; stockValueMinor?: number | null; stockQty: number | null; minQty: number; taxable: boolean; active: boolean; version: number; barcodes: string[]; units: { id: string; label: string; multiplier: number; sellingMinor: number }[] }
interface Line { p: Product; unitId: string | null; qty: number; discount: number; price: number | null; reason: string }
interface Pending { key: string; input: any; branchId: string }
// Demo and real bills waiting for an answer are kept apart.
const PENDING = () => (mode.demo ? "vj_pending_demo" : "vj_pending");
const pending = { get: (): Pending | null => { try { return JSON.parse(sessionStorage.getItem(PENDING()) ?? "null"); } catch { return null; } }, set: (p: Pending | null) => { try { if (p) sessionStorage.setItem(PENDING(), JSON.stringify(p)); else sessionStorage.removeItem(PENDING()); } catch { /* optional */ } } };
const unitOf = (l: Line) => l.p.units.find((u) => u.id === l.unitId);
const listPrice = (l: Line) => unitOf(l)?.sellingMinor ?? l.p.priceMinor;
const toItem = (l: Line): CartItemT => ({ productId: l.p.id, unitId: l.unitId, quantity: l.qty, lineDiscountMinor: l.discount, overridePriceMinor: l.price, overrideReason: l.reason });

export default function Pos() {
  const { me, branchId, t, lang, can, online, setBranchId } = useSession(), qc = useQueryClient(), toast = useToast();
  const [cart, setCart] = useState<Line[]>([]), [bill, setBill] = useState(0), [customer, setCustomer] = useState<Customer | null>(null), [heldId, setHeldId] = useState<string | null>(null);
  const [q, setQ] = useState(""), [dq, setDq] = useState(""), [cat, setCat] = useState(""), [hi, setHi] = useState(0), [sel, setSel] = useState(-1);
  const [box, setBox] = useState<null | "pay" | "customer" | "hold" | "discount" | "line" | "shift">(null), [done, setDone] = useState<Sale | null>(null), [last, setLast] = useState<Sale | null>(null), [miss, setMiss] = useState(""), [mobileCart, setMobileCart] = useState(false);
  const [payBy, setPayBy] = useState<"cash" | "credit">("cash");
  const [recover, setRecover] = useState<Pending | null>(pending.get);
  const input = useRef<HTMLInputElement>(null), b = me!.branches.find((x) => x.id === branchId), tax = me!.business.tax;
  useEffect(() => { const h = setTimeout(() => setDq(q.trim()), 150); return () => clearTimeout(h); }, [q]);
  useEffect(() => { document.title = `${t("Sell")} · VJ POS`; }, [t]);
  const cats = useGet<{ id: string; name: string; active: number; productCount: number }[]>("categories", "/categories");
  const path = `/products${qs({ branchId, q: dq, categoryId: dq ? "" : cat, limit: 60 })}`;
  const list = useQuery({ queryKey: ["products", "pos", path], queryFn: () => get<Product[]>(path), enabled: !!branchId, placeholderData: (d) => d, staleTime: 15_000 });
  const shift = useGet<any>("shift", `/cash-sessions/current?branchId=${branchId}`, !!branchId);
  useEffect(() => { draft.lines = cart.length; return () => { draft.lines = 0; }; }, [cart.length]);
  const nameOf = (p: Product) => (lang === "si" && p.nameSi) || p.nameEn;

  const priced = useMemo(() => { try { return priceCart(cart.map((l) => ({ quantity: l.qty, unitMinor: l.price ?? listPrice(l), lineDiscountMinor: l.discount, taxable: l.p.taxable })), bill, tax); } catch { return null; } }, [cart, bill, tax]);
  const add = useCallback((p: Product) => {
    setDone(null); setMiss("");
    setCart((c) => { const k = c.findIndex((l) => l.p.id === p.id && !l.unitId && l.price == null); return k < 0 ? [...c, { p, unitId: null, qty: 1, discount: 0, price: null, reason: "" }] : c.map((l, i) => (i === k ? { ...l, p, qty: l.qty + 1 } : l)); });
  }, []);
  const edit = (k: number, o: Partial<Line>) => setCart((c) => c.map((l, i) => (i === k ? { ...l, ...o } : l)));
  const remove = (k: number) => setCart((c) => c.filter((_, i) => i !== k));
  const clear = useCallback(() => { setCart([]); setBill(0); setCustomer(null); setHeldId(null); setMobileCart(false); setTimeout(() => input.current?.focus()); }, []);
  const scan = useCallback(async (raw: string) => {
    const code = raw.trim();
    if (!code || !branchId) return;
    setMiss("");
    try { add(await get<Product>(`/products/barcode/${encodeURIComponent(code)}?branchId=${branchId}`)); setQ(""); return true; }
    catch (e) { if ((e as ApiFail).status === 404) { setMiss(code); return false; } toast(t((e as Error).message)); return false; }
  }, [branchId, add, toast, t]);
  async function enter() {
    const typed = q.trim(), rows = list.data ?? [];
    if (!typed) return;
    // A scanner types a whole code and presses Enter before the list has loaded, so the exact code is always tried first.
    if (await scan(typed)) return;
    if (dq === typed && !list.isFetching && rows[hi] && !/^\d{8,}$/.test(typed)) { add(rows[hi]!); setQ(""); setMiss(""); }
  }
  const newSale = useCallback(() => { setDone(null); clear(); }, [clear]);
  const reprint = useCallback(async () => { if (!last) return toast(t("No bill to reprint yet")); try { await printSale((await api<Sale>("POST", `/sales/${last.id}/reprint`, {})).data, true); } catch (e) { toast(t((e as Error).message)); } }, [last, toast, t]);

  // Keyboard: function keys work anywhere on this screen; a scan also works when the search box is not focused.
  const hot = useKeys(), keys = useRef<(e: KeyboardEvent) => void>(() => {}), buf = useRef({ s: "", at: 0 });
  keys.current = (e) => {
    const hit = pressed(e);
    // The Pay key pressed again inside the payment window completes the sale.
    if (document.querySelector("dialog[open]")) { if (hit) { e.preventDefault(); if (hit === "pay" && !e.repeat) (document.getElementById("pay") as HTMLFormElement | null)?.requestSubmit(); } return; }
    const go: Partial<Record<ShortcutId, () => void>> = { search: () => { input.current?.focus(); input.current?.select(); }, customer: () => setBox("customer"), hold: () => setBox("hold"), qty: () => { const all = document.querySelectorAll<HTMLInputElement>("[data-qty]"); all[all.length - 1]?.focus(); }, clear: () => { if (done) newSale(); else if (cart.length && confirm(t("Clear this bill?"))) clear(); }, discount: () => cart.length && can("sales.discount") && setBox("discount"), pay: () => { if (cart.length && priced && online) setBox("pay"); }, reprint };
    if (hit && go[hit]) { e.preventDefault(); if (!e.repeat) go[hit]!(); return; }
    if (done && e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON") { e.preventDefault(); newSale(); return; }
    if ((e.target as HTMLElement).closest("input,select,textarea") || e.ctrlKey || e.metaKey || e.altKey) return;
    const now = performance.now();
    if (now - buf.current.at > 50) buf.current.s = "";
    buf.current.at = now;
    if (e.key === "Enter" && buf.current.s.length >= 4) { e.preventDefault(); void scan(buf.current.s); buf.current.s = ""; } else if (e.key.length === 1) buf.current.s += e.key;
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); addEventListener("keydown", h); return () => removeEventListener("keydown", h); }, []);

  const finish = useCallback((s: Sale) => {
    pending.set(null); setRecover(null); setBox(null); clear(); setDone(s); setLast(s); setMobileCart(true);
    for (const k of ["products", "shift", "sales", "dashboard", "customers", "held"]) void qc.invalidateQueries({ queryKey: [k] });
  }, [clear, qc]);

  // "Edit bill" sends the items of a cancelled bill here.
  const loc = useLocation(), nav = useNavigate(), editing = (loc.state as any)?.edit;
  useEffect(() => {
    if (!editing || !branchId) return;
    let on = true;
    void (async () => {
      try {
        const lines: Line[] = [];
        for (const x of editing.items) { const p = await get<Product>(`/products/${x.productId}?branchId=${branchId}`), u = p.units.find((k) => k.label === x.unitLabel && x.unitLabel !== p.baseUnit), changed = x.priceMinor !== (u?.sellingMinor ?? p.priceMinor); lines.push({ p, unitId: u?.id ?? null, qty: x.quantity, discount: x.discountMinor, price: changed ? x.priceMinor : null, reason: changed ? "Edited bill" : "" }); }
        const c = editing.customerId ? await get<Customer>(`/customers/${editing.customerId}`) : null;
        if (on) { setCart(lines); setCustomer(c); setBill(0); setDone(null); setMobileCart(true); nav("/pos", { replace: true, state: null }); }
      } catch (e) { toast(t((e as Error).message)); }
    })();
    return () => { on = false; };
  }, [editing, branchId, nav, toast, t]);

  if (!branchId) return <div className="grid min-h-full place-content-center gap-4 p-6 text-center"><h1 className="text-lg font-semibold">{t("Which branch are you selling from?")}</h1><div className="flex flex-wrap justify-center gap-2">{me!.branches.filter((x) => x.active && x.perms.includes("sales.create")).map((x) => <Button key={x.id} kind="primary" onClick={() => setBranchId(x.id)}>{x.name}</Button>)}</div></div>;
  if (!b!.active) return <Empty>{t("This branch is not active")}</Empty>;
  if (recover) return <Recover p={recover} onFound={finish} onDrop={() => { pending.set(null); setRecover(null); }} />;

  const units = cart.reduce((s, l) => s + l.qty, 0);
  return <div className="flex h-full min-h-0 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(380px,440px)]">
    <section aria-label={t("Products")} className={cx("min-h-0 flex-1 flex-col gap-3 p-3 lg:flex lg:p-4", mobileCart ? "hidden" : "flex")}>
      <h1 className="sr-only">{t("Sell")}</h1>
      <div className="flex gap-2">
        <input ref={input} autoFocus type="search" value={q} onChange={(e) => { setQ(e.target.value); setHi(0); setMiss(""); }} aria-label={t("Scan a barcode or search products")} placeholder={`${t("Scan a barcode or search products")}${hot.search && ` (${hot.search})`}`} className="field min-h-12 text-base"
          onKeyDown={(e) => { const n = list.data?.length ?? 0; if (e.key === "Enter") { e.preventDefault(); void enter(); } else if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, n - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); } else if (e.key === "Escape") setQ(""); }} />
        <Button onClick={() => setBox("hold")} title={hot.hold} className="min-h-12 shrink-0 whitespace-nowrap"><PauseCircle className="size-5" aria-hidden /><span className="max-sm:sr-only">{t("Held bills")}</span></Button>
      </div>
      {shift.data === null && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warn-soft px-3 py-2 text-warn"><span>{t("Open your shift before taking or paying out cash")}</span><Button onClick={() => setBox("shift")}>{t("Open shift")}</Button></div>}
      {miss && <Alert>{t("No product has this barcode")}: <span className="num">{miss}</span></Alert>}
      {!dq && <div className="-mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 py-1" role="group" aria-label={t("Categories")}>{[{ id: "", name: t("All"), active: 1, productCount: 1 }, ...(cats.data ?? [])].filter((c) => c.active && c.productCount).map((c) => <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(c.id)} className={cx("min-h-10 shrink-0 rounded-lg border px-3 font-medium", cat === c.id ? "border-navy bg-navy text-white" : "border-field bg-white hover:bg-canvas")}>{c.name}</button>)}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto pb-24 lg:pb-0">
        {list.isPending ? <Loading /> : list.isError && !list.data ? <Failed error={list.error} retry={() => list.refetch()} /> : !list.data!.length ? <Empty>{t("No products found")}</Empty> :
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-3 2xl:grid-cols-4">{list.data!.map((p, k) => { const out = p.kind === "STOCK" && !p.stockQty; return <li key={p.id}><button type="button" onClick={() => add(p)} disabled={out} className={cx("panel m-tile grid h-full min-h-24 w-full content-between gap-2 p-3 text-left hover:border-brand disabled:opacity-60 disabled:hover:border-line", dq && k === hi && "border-brand ring-1 ring-brand")}>
            <span className="line-clamp-2 font-medium leading-snug">{nameOf(p)}</span>
            <span className="flex flex-wrap items-baseline justify-between gap-x-2"><Money v={p.priceMinor} className="text-base font-semibold" /><span className={cx("num text-xs", out ? "font-medium text-bad" : p.kind === "STOCK" && p.stockQty! <= p.minQty ? "font-medium text-warn" : "text-mute")}>{p.kind === "SERVICE" ? `/ ${p.baseUnit}` : out ? t("Out of stock") : `${p.stockQty} ${p.baseUnit}`}</span></span>
          </button></li>; })}</ul>}
      </div>
    </section>

    <section aria-label={t("Bill")} className={cx("min-h-0 flex-1 flex-col border-line bg-white lg:flex lg:border-l", mobileCart ? "flex" : "hidden")}>
      {done && !cart.length ? <Done s={done} onNew={newSale} /> : <>
        <div className="flex items-center gap-2 border-b border-line p-3"><Button className="min-w-0 flex-1 !justify-start" onClick={() => setBox("customer")}><UserRound className="size-4 shrink-0" aria-hidden /><span className="truncate">{customer ? customer.name : t("Add customer")}</span><Hint k={hot.customer} /></Button>
          {customer && <Button kind="quiet" onClick={() => setCustomer(null)}>{t("Remove")}</Button>}{cart.length > 0 && <Button kind="quiet" aria-label={t("Clear bill")} title={t("Clear bill")} className="!px-3" onClick={() => { if (confirm(t("Clear this bill?"))) clear(); }}><Trash2 className="size-5" /></Button>}</div>
        <ul className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">{!cart.length && <li><Empty>{t("Scan or choose a product to start")}</Empty></li>}
          {cart.map((l, k) => <li key={`${l.p.id}-${k}`} className="m-line grid gap-1.5 border-b border-line px-3 py-2.5">
            <div className="flex items-start justify-between gap-3"><span className="font-medium leading-snug">{nameOf(l.p)}</span><Money v={priced?.lines[k]?.grossMinor} className="font-semibold" /></div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-lg border border-field"><button type="button" aria-label={t("Less")} className="grid size-10 place-content-center" onClick={() => (l.qty > 1 ? edit(k, { qty: l.qty - 1 }) : remove(k))}>{l.qty > 1 ? <Minus className="size-4" /> : <Trash2 className="size-4" />}</button>
                <input aria-label={`${t("Quantity")}: ${nameOf(l.p)}`} data-qty inputMode="numeric" value={l.qty} onFocus={(e) => e.target.select()} onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "").slice(0, 6)); edit(k, { qty: n || 1 }); }} className="num h-10 w-14 text-center text-base" />
                <button type="button" aria-label={t("More")} className="grid size-10 place-content-center" onClick={() => edit(k, { qty: l.qty + 1 })}><Plus className="size-4" /></button></div>
              {l.p.units.length > 0 ? <select aria-label={t("Unit")} value={l.unitId ?? ""} onChange={(e) => edit(k, { unitId: e.target.value || null, price: null, reason: "" })} className="field !w-auto !min-h-10"><option value="">{l.p.baseUnit}</option>{l.p.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</select> : <span className="text-mute">{l.p.baseUnit}</span>}
              <span className="num text-mute">x {formatLKR(l.price ?? listPrice(l))}</span>
              {(can("sales.override_price") || can("sales.discount")) && <Button kind="quiet" className="ml-auto !min-h-10 !px-2.5" aria-label={`${t("Change price or discount")}: ${nameOf(l.p)}`} onClick={() => { setSel(k); setBox("line"); }}><Pencil className="size-4" /></Button>}
            </div>
            {(l.discount > 0 || l.price != null) && <div className="flex gap-2">{l.price != null && <Badge tone="warn">{t("Price changed")}</Badge>}{l.discount > 0 && <Badge tone="brand">{t("Discount")} {formatLKR(l.discount)}</Badge>}</div>}
          </li>)}</ul>
        <div className="grid gap-2 border-t border-line p-3 max-lg:pb-20">
          {!!priced && (priced.discountMinor > 0 || priced.taxMinor > 0) && <><Sum k={t("Subtotal")} v={priced.subtotalMinor} />{priced.discountMinor > 0 && <Sum k={t("Discount")} v={-priced.discountMinor} />}{priced.taxMinor > 0 && <Sum k={tax.name} v={priced.taxMinor} />}</>}
          {!priced && <Alert>{t("The discount is more than the bill")}</Alert>}
          <div className="flex items-baseline justify-between"><span className="text-base font-medium">{t("Total")} <span className="text-mute">({units})</span></span><span key={priced?.totalMinor ?? 0} className="m-bump"><Money v={priced?.totalMinor ?? 0} className="text-3xl font-semibold" /></span></div>
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={!cart.length} onClick={() => setBox("hold")}><PauseCircle className="size-4" aria-hidden />{t("Hold")}<Hint k={hot.hold} /></Button>
            {can("sales.discount") ? <Button disabled={!cart.length} onClick={() => setBox("discount")}><Tag className="size-4" aria-hidden />{t("Discount")}<Hint k={hot.discount} /></Button> : <Button disabled={!last} onClick={reprint}><Printer className="size-4" aria-hidden />{t("Reprint last")}<Hint k={hot.reprint} /></Button>}
          </div>
          <Button kind="primary" className="min-h-14 text-lg" disabled={!cart.length || !priced || !online} onClick={() => setBox("pay")}>{online ? <>{t("Pay")}<Hint k={hot.pay} /></> : t("No connection")}</Button>
        </div></>}
    </section>
    <div className="fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] z-10 border-t border-line bg-white p-2 lg:hidden"><Button kind={mobileCart ? "plain" : "primary"} className="w-full" onClick={() => setMobileCart((v) => !v)}>{mobileCart ? t("Back to products") : <>{t("View bill")} ({units}) · {formatLKR(priced?.totalMinor ?? 0)}</>}</Button></div>

    {box === "pay" && <Pay cart={cart} bill={bill} customer={customer} heldId={heldId} branchId={branchId} expected={priced!.totalMinor} initial={payBy} onClose={() => { setPayBy("cash"); setBox(null); }} onDone={(s) => { setPayBy("cash"); finish(s); }} onUncertain={(p) => { setBox(null); setRecover(p); }} onCustomer={() => { setPayBy("credit"); setBox("customer"); }} />}
    {box === "customer" && <PickCustomer onClose={() => { setPayBy("cash"); setBox(null); }} onPick={(c) => { setCustomer(c); setBox(payBy === "credit" ? "pay" : null); }} />}
    {box === "shift" && <OpenShift branchId={branchId} onClose={() => setBox(null)} />}
    {box === "hold" && <Hold cart={cart} bill={bill} customer={customer} branchId={branchId} onClose={() => setBox(null)} onHeld={() => { setBox(null); clear(); toast(t("Bill held")); }}
      onResume={async (h) => {
        const products = await Promise.all([...new Set<string>(h.cart.map((x: CartItemT) => x.productId))].map((id) => get<Product>(`/products/${id}?branchId=${branchId}`))), m = new Map(products.map((p) => [p.id, p]));
        setCart(h.cart.map((x: CartItemT) => { const p = m.get(x.productId)!; return { p, unitId: p.units.some((u) => u.id === x.unitId) ? x.unitId : null, qty: x.quantity, discount: x.lineDiscountMinor, price: x.overridePriceMinor, reason: x.overrideReason }; }));
        setBill(h.billDiscountMinor); setCustomer(h.customerId ? await get(`/customers/${h.customerId}`) : null); setHeldId(h.id); setDone(null); setBox(null);
      }} />}
    {box === "discount" && <BillDiscount value={bill} max={b!.maxDiscountBp} subtotal={priced?.subtotalMinor ?? 0} onClose={() => setBox(null)} onSave={(v) => { setBill(v); setBox(null); }} />}
    {box === "line" && cart[sel] && <EditLine l={cart[sel]!} list={listPrice(cart[sel]!)} onClose={() => setBox(null)} onSave={(o) => { edit(sel, o); setBox(null); }} />}
  </div>;
}
/** The key for a button, on screens that normally have a keyboard. It is not part of the button's spoken name. */
const Hint = ({ k }: { k: string }) => (k ? <kbd aria-hidden className="ml-1 font-sans text-xs font-normal opacity-70 max-lg:hidden">{k}</kbd> : null);
const Sum = ({ k, v }: { k: string; v: number }) => <div className="flex justify-between text-mute"><span>{k}</span><Money v={v} className="!text-mute" /></div>;

function Done({ s, onNew }: { s: Sale; onNew: () => void }) {
  const { t } = useSession(), change = s.payments.find((p) => p.method === "cash")?.changeMinor ?? 0;
  return <div className="m-stack grid flex-1 content-center gap-5 p-6 text-center" role="status"><div className="m-pop mx-auto grid size-14 place-content-center rounded-full bg-good-soft text-good"><Tick className="size-7" aria-hidden /></div>
    <div><h2 className="text-lg font-semibold">{t("Bill saved")}</h2><p className="num text-mute">{s.invoiceNo} · {formatLKR(s.totalMinor)}</p></div>
    {s.payments.some((p) => p.method === "cash") && <div><p className="text-mute">{t("Change")}</p><Money v={change} className="text-4xl font-semibold" /></div>}
    <div className="grid gap-2"><Button autoFocus kind="primary" className="min-h-12" onClick={() => printSale(s)}><Printer className="size-5" aria-hidden />{t("Print receipt")}</Button><WhatsApp className="min-h-12" phone={s.customerPhone} text={billText(s)} bill={s} /><Button className="min-h-12" onClick={onNew}>{t("New bill")}</Button><Link to={`/sales/${s.id}`} className="py-2 font-medium text-brand-ink hover:underline">{t("View bill")}</Link></div></div>;
}

function Recover({ p, onFound, onDrop }: { p: Pending; onFound: (s: Sale) => void; onDrop: () => void }) {
  const { t, online } = useSession(), [missing, setMissing] = useState(false);
  const check = useAction(async () => { const s = await get<Sale | null>(`/sales/by-key/${p.key}`); if (s) onFound(s); else setMissing(true); });
  const again = useAction(async () => { onFound((await api<Sale>("POST", "/sales", p.input, p.key)).data); });
  const { run } = check; useEffect(() => { if (online) void run(); }, [online, run]);
  return <div className="grid h-full place-content-center p-6"><div className="panel grid max-w-md gap-4 p-6"><h1 className="text-lg font-semibold">{missing ? t("The last bill was not saved") : t("Checking the last bill")}</h1>
    <p>{missing ? t("No money or stock was recorded. You can send the same bill again or discard it.") : t("The connection was lost while saving. Do not take payment again until this check is done.")}</p>
    <p className="num text-2xl font-semibold">{formatLKR(p.input.expectedTotalMinor)}</p><Alert error={again.error ?? check.error} />
    <div className="flex flex-wrap gap-2">{missing ? <><Button kind="primary" busy={again.busy} onClick={() => again.run()}>{t("Send again")}</Button><Button onClick={onDrop} disabled={again.busy || again.error?.uncertain}>{t("Discard")}</Button></> : <Button kind="primary" busy={check.busy} onClick={() => check.run()}><RotateCcw className="size-4" aria-hidden />{t("Check again")}</Button>}</div></div></div>;
}

function Pay({ cart, bill, customer, heldId, branchId, expected, initial, onClose, onDone, onUncertain, onCustomer }: { initial: "cash" | "credit"; cart: Line[]; bill: number; customer: Customer | null; heldId: string | null; branchId: string; expected: number; onClose: () => void; onDone: (s: Sale) => void; onUncertain: (p: Pending) => void; onCustomer: () => void }) {
  const { t } = useSession(), items = useMemo(() => cart.map(toItem), [cart]);
  const quote = useQuery({ queryKey: ["quote", branchId, items, bill], queryFn: async () => (await api<any>("POST", "/sales/quote", { branchId, items, billDiscountMinor: bill })).data, staleTime: 0, gcTime: 0, retry: false });
  const [fresh, setFresh] = useState<any>(null), Q = fresh ?? quote.data, total: number = Q?.totalMinor ?? expected;
  const [mode, setMode] = useState<"cash" | "card" | "bank" | "credit" | "split">(initial), [part, setPart] = useState({ card: "", bank: "", credit: "" }), [ref, setRef] = useState({ card: "", bank: "" }), [got, setGot] = useState(""), [confirmed, setConfirmed] = useState(false);
  const amt = (m: "card" | "bank" | "credit") => (mode === m ? total : mode === "split" ? parseLKR(part[m] || "0") ?? NaN : 0);
  const card = amt("card"), bank = amt("bank"), credit = amt("credit"), cash = total - card - bank - credit, tender = got ? parseLKR(got) : cash, external = card > 0 || bank > 0;
  const bad = Number.isNaN(cash) || cash < 0 ? "Payments are more than the total" : cash > 0 && (tender == null || tender < cash) ? "Cash received is less than the cash amount" : credit > 0 && !customer ? "Choose a customer for a credit sale" : card > 0 && !ref.card.trim() || bank > 0 && !ref.bank.trim() ? "Enter the slip or reference number" : external && !confirmed ? "Confirm that the payment was approved" : null;
  const short = Q?.short as { nameEn: string; available: number; wanted: number }[] | undefined, saleKey = useRef(newKey()), changed = Q && Q.totalMinor !== expected;
  const pay = useAction(async () => {
    const payments = [cash > 0 || total === 0 ? { method: "cash", appliedMinor: cash, tenderedMinor: Math.max(tender ?? 0, cash) } : null, card > 0 && { method: "card", appliedMinor: card, reference: ref.card.trim() }, bank > 0 && { method: "bank", appliedMinor: bank, reference: ref.bank.trim() }, credit > 0 && { method: "credit", appliedMinor: credit }].filter(Boolean);
    const input = { branchId, items, billDiscountMinor: bill, customerId: customer?.id ?? null, heldBillId: heldId, quoteVersion: Q.quoteVersion, expectedTotalMinor: total, payments }, p = { key: saleKey.current, input, branchId };
    pending.set(p);
    try { const s = (await api<Sale>("POST", "/sales", input, p.key)).data; onDone(s); }
    catch (e) {
      const x = e as ApiFail;
      if (x.uncertain) return onUncertain(p);
      pending.set(null); saleKey.current = newKey();
      if (x.extra.quote) setFresh(x.extra.quote); else if (x.code === "INSUFFICIENT_STOCK") setFresh({ ...Q, short: x.extra.items });
      throw e;
    }
  });
  // A fast cashier can press Enter before the server has confirmed the prices. Keep that press and finish as soon as they arrive, but never when the total changed.
  const [queued, setQueued] = useState(false), ok = !!Q && !bad && !short?.length, { run } = pay;
  useEffect(() => { if (queued && (Q || quote.isError)) { setQueued(false); if (ok && !changed) void run(); } }, [queued, Q, quote.isError, ok, changed, run]);
  const round = [...new Set([total, ...[10000, 50000, 100000, 500000].map((n) => Math.ceil(total / n) * n)])].filter((n) => n > 0).slice(0, 5), tab = (m: typeof mode, label: string) => <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setConfirmed(false); }} className={cx("min-h-11 rounded-lg border px-2 font-medium", mode === m ? "border-navy bg-navy text-white" : "border-field hover:bg-canvas")}>{t(label)}</button>;
  return <Dialog title={t("Payment")} onClose={() => !pay.busy && onClose()} foot={<><Button onClick={onClose} disabled={pay.busy}>{t("Back")}</Button><Button kind="primary" form="pay" type="submit" className="min-w-40" busy={pay.busy || queued} disabled={!ok}>{t("Complete sale")}</Button></>}>
    <form id="pay" className="grid gap-4" onKeyDown={(e) => { if (e.key === "Enter" && !Q && !bad && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); setQueued(true); } }} onSubmit={(e) => { e.preventDefault(); if (ok) void run(); else if (!Q && !bad) setQueued(true); }}>
      <div className="text-center"><p className="text-mute">{t("To pay")}</p><p className="num text-4xl font-semibold">{formatLKR(total)}</p></div>
      {changed && <div role="alert" className="rounded-lg bg-warn-soft px-3 py-2.5 text-warn">{t("The price changed. The new total is shown here.")}</div>}
      <Alert error={quote.error} />{pay.error && <Alert error={pay.error} />}
      {!!short?.length && <Alert>{short.map((s) => <p key={s.nameEn}>{s.nameEn}: {t("only")} {s.available} {t("in stock")}</p>)}</Alert>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{tab("cash", "Cash")}{tab("card", "Card")}{tab("bank", "Bank")}{tab("credit", "Credit")}{tab("split", "Split")}</div>
      {mode === "split" && <div className="grid grid-cols-3 gap-2">{(["card", "bank", "credit"] as const).map((m) => <MoneyText key={m} label={t(METHOD[m]!)} value={part[m]} onValue={(v) => setPart({ ...part, [m]: v })} />)}</div>}
      {(credit > 0 || mode === "credit") && (customer ? <div className="rounded-lg bg-canvas p-3"><p className="font-medium">{customer.name}</p><p className="text-mute">{t("Owes")} {formatLKR(customer.balanceMinor)} · {t("Limit")} {formatLKR(customer.creditLimitMinor)}</p></div> : <Button onClick={onCustomer}><UserRound className="size-4" aria-hidden />{t("Choose customer")}</Button>)}
      {(["card", "bank"] as const).map((m) => (m === "card" ? card : bank) > 0 && <Text key={m} label={`${t(METHOD[m]!)}: ${t("slip or reference number")}`} hint={m === "card" ? "Never enter the card number" : undefined} value={ref[m]} onValue={(v) => setRef({ ...ref, [m]: v })} autoComplete="off" />)}
      {external && <Check label={t("The payment was approved on the card machine or in the bank")} checked={confirmed} onChange={setConfirmed} />}
      {cash > 0 && <><MoneyText autoFocus label={t("Cash received")} value={got} onValue={setGot} placeholder={formatLKR(cash)} />
        {mode === "cash" && <div className="flex flex-wrap gap-2">{round.map((n) => <Button key={n} onClick={() => setGot(formatLKR(n))}>{formatLKR(n)}</Button>)}</div>}
        <div className="flex items-baseline justify-between rounded-lg bg-canvas p-3"><span className="font-medium">{t("Change")}</span><Money v={tender != null && tender >= cash ? tender - cash : null} className="text-2xl font-semibold" /></div></>}
      {bad && <p className="text-mute" role="status">{t(bad)}</p>}
    </form></Dialog>;
}

function PickCustomer({ onClose, onPick }: { onClose: () => void; onPick: (c: Customer) => void }) {
  const { t, can } = useSession(), [q, setQ] = useState(""), [dq, setDq] = useState(""), [add, setAdd] = useState(false);
  useEffect(() => { const h = setTimeout(() => setDq(q), 200); return () => clearTimeout(h); }, [q]);
  const r = useGet<Customer[]>("customers", `/customers${qs({ q: dq, limit: 20 })}`);
  if (add) return <CustomerForm onClose={() => setAdd(false)} onSaved={onPick} />;
  return <Dialog title={t("Choose customer")} onClose={onClose} foot={can("customers.manage") && <Button onClick={() => setAdd(true)}><Plus className="size-4" aria-hidden />{t("New customer")}</Button>}>
    <Text autoFocus type="search" label={t("Name or phone")} value={q} onValue={setQ} /><ul className="mt-3 grid">{r.data?.filter((c) => c.active).map((c) => <li key={c.id}><button type="button" onClick={() => onPick(c)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-3 text-left hover:bg-canvas"><span><span className="font-medium">{c.name}</span> <span className="num text-mute">{c.phone}</span></span>{c.balanceMinor > 0 && <Badge tone="warn">{t("Owes")} {formatLKR(c.balanceMinor)}</Badge>}</button></li>)}{r.data?.length === 0 && <Empty>{t(dq.trim().length < 3 && !can("credit.collect", "") && !can("sales.read", "") ? "Type at least 3 letters or numbers" : "No customers found")}</Empty>}</ul></Dialog>;
}

function Hold({ cart, bill, customer, branchId, onClose, onHeld, onResume }: { cart: Line[]; bill: number; customer: Customer | null; branchId: string; onClose: () => void; onHeld: () => void; onResume: (h: any) => Promise<void> }) {
  const { t, lang } = useSession(), qc = useQueryClient(), [label, setLabel] = useState(""), r = useGet<any[]>("held", `/held-bills?branchId=${branchId}`);
  const save = useAction(async () => { await api("POST", "/held-bills", { branchId, customerId: customer?.id ?? null, label, cart: cart.map(toItem), billDiscountMinor: bill }); void qc.invalidateQueries({ queryKey: ["held"] }); onHeld(); });
  const open = useAction((_k, h: any) => onResume(h)), drop = useAction(async (_k, id: string) => { await api("DELETE", `/held-bills/${id}`); await qc.invalidateQueries({ queryKey: ["held"] }); });
  return <Dialog title={t("Held bills")} onClose={onClose}><div className="grid gap-4">
    {cart.length > 0 && <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save.run(); }}><Text wrap="flex-1" autoFocus label={t("Note for this bill")} value={label} onValue={setLabel} maxLength={60} /><Button kind="primary" type="submit" busy={save.busy}>{t("Hold")}</Button></form>}
    <Alert error={save.error ?? open.error ?? drop.error} />
    {cart.length > 0 && !!r.data?.length && <p className="text-mute">{t("Hold or clear the current bill before opening another")}</p>}
    <ul className="grid gap-2">{r.data?.map((h) => <li key={h.id} className="flex items-center justify-between gap-3 rounded-lg border border-line p-3"><div className="min-w-0"><p className="truncate font-medium">{h.label || h.customer || t("Bill")}</p><p className="text-mute">{h.cart.length} {t("items")} · {h.cashier} · {when(h.createdAt, lang)}</p></div><div className="flex gap-1"><Button disabled={cart.length > 0} busy={open.busy} onClick={() => open.run(h)}>{t("Open")}</Button><Button kind="quiet" className="!px-3" aria-label={t("Delete")} onClick={() => { if (confirm(t("Delete this held bill?"))) void drop.run(h.id); }}><Trash2 className="size-4" /></Button></div></li>)}</ul>
    {r.data?.length === 0 && <Empty>{t("No held bills")}</Empty>}{r.isPending && <Loading />}</div></Dialog>;
}

function BillDiscount({ value, max, subtotal, onClose, onSave }: { value: number; max: number; subtotal: number; onClose: () => void; onSave: (v: number) => void }) {
  const { t } = useSession(), [v, setV] = useState(value ? formatLKR(value) : ""), n = v ? parseLKR(v) : 0;
  return <Dialog title={t("Bill discount")} onClose={onClose} foot={<><Button onClick={() => onSave(0)}>{t("Remove")}</Button><Button kind="primary" form="disc" type="submit" disabled={n == null}>{t("Apply")}</Button></>}><form id="disc" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (n != null) onSave(n); }}>
    <MoneyText autoFocus label={t("Discount amount (LKR)")} value={v} onValue={setV} error={n == null ? "Enter a valid amount" : undefined} /><div className="flex flex-wrap gap-2">{[5, 10, 15].filter((p) => p * 100 <= max).map((p) => <Button key={p} onClick={() => setV(formatLKR(Math.floor((subtotal * p) / 100)))}>{p}%</Button>)}</div>
    <p className="text-mute">{t("Your discount limit")}: {max / 100}% ({formatLKR(Math.floor((subtotal * max) / 10000))})</p></form></Dialog>;
}
function EditLine({ l, list, onClose, onSave }: { l: Line; list: number; onClose: () => void; onSave: (o: Partial<Line>) => void }) {
  const { t, can } = useSession(), [price, setPrice] = useState(formatLKR(l.price ?? list)), [disc, setDisc] = useState(l.discount ? formatLKR(l.discount) : ""), [reason, setReason] = useState(l.reason), p = parseLKR(price), d = disc ? parseLKR(disc) : 0, changed = p !== list, ok = p != null && d != null && d <= p * l.qty && (!changed || reason.trim());
  return <Dialog title={l.p.nameEn} onClose={onClose} foot={<Button kind="primary" type="submit" form="line" disabled={!ok}>{t("Apply")}</Button>}><form id="line" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ price: changed ? p : null, reason: changed ? reason.trim() : "", discount: d! }); }}>
    {can("sales.override_price") && <MoneyText label={t("Price for this bill")} hint={`${t("Normal price")}: ${formatLKR(list)}`} value={price} onValue={setPrice} error={p == null ? "Enter a valid amount" : undefined} />}{changed && <Text label={t("Reason for the changed price")} value={reason} onValue={setReason} maxLength={120} />}
    {can("sales.discount") && <MoneyText label={t("Discount on this line (LKR)")} value={disc} onValue={setDisc} error={d == null || (p != null && d > p * l.qty) ? "Enter a valid amount" : undefined} />}</form></Dialog>;
}
