import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/noto-sans-sinhala/wght.css";
import "./styles.css";
import type { Permission } from "@vj/domain";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BarChart3, Barcode, Boxes, Building2, ClipboardList, CreditCard, DatabaseBackup, FileUp, HandCoins, History, LayoutDashboard, Lock, LogOut, Menu, Package, PanelLeftClose, PanelLeftOpen, Receipt as ReceiptIcon, ScrollText, Settings as Cog, ShoppingCart, Tags, Truck, Users, UserCog, Wallet, WifiOff, X, type LucideIcon } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router";
import { Alert, Button, cx, Dialog, Empty, Loading, Text, ToastProvider } from "./components/ui";
import { Curtain } from "./components/auth-scene";
import { ConfirmPassword, SetPin } from "./components/pin";
import { api, store, useAction } from "./lib/api";
import { draft } from "./lib/draft";
import { pressed, type ShortcutId } from "./lib/shortcuts";
import Login from "./pages/auth";
import { SessionProvider, useSession } from "./lib/session";

const L = <M extends Record<string, any>>(f: () => Promise<M>, k: keyof M) => lazy(async () => ({ default: (await f())[k] }));
const inv = () => import("./pages/inventory"), cust = () => import("./pages/customers"), cash = () => import("./pages/cash"), sale = () => import("./pages/sales"), ins = () => import("./pages/insight"), adm = () => import("./pages/admin");
type P = Permission | null;
interface Item { to: string; label: string; icon: LucideIcon; perm: P; business?: boolean; page: ReactNode }
const pg = (C: React.ComponentType) => <C />;
const NAV: [string, Item[]][] = [
  ["Overview", [{ to: "/app", label: "Overview", icon: LayoutDashboard, perm: "reports.read", page: pg(L(ins, "Dashboard")) }]],
  ["Sales", [{ to: "/pos", label: "Sell", icon: ShoppingCart, perm: "sales.create", page: pg(lazy(() => import("./pages/pos"))) }, { to: "/sales", label: "Bills", icon: ReceiptIcon, perm: "sales.create", page: pg(L(sale, "Sales")) }, { to: "/cash-sessions", label: "Shifts and cash", icon: Wallet, perm: "sales.create", page: pg(L(cash, "Shifts")) }]],
  ["Inventory", [{ to: "/inventory/products", label: "Products", icon: Package, perm: "inventory.read", page: pg(L(inv, "Products")) }, { to: "/inventory/stock", label: "Stock", icon: Boxes, perm: "inventory.read", page: pg(L(inv, "Stock")) }, { to: "/inventory/labels", label: "Barcode labels", icon: Barcode, perm: "inventory.read", page: pg(L(() => import("./pages/labels"), "Labels")) }, { to: "/inventory/categories", label: "Categories", icon: Tags, perm: "catalog.manage", page: pg(L(inv, "Categories")) }, { to: "/inventory/purchases", label: "Purchases", icon: ClipboardList, perm: "inventory.adjust", page: pg(L(inv, "Purchases")) }, { to: "/inventory/suppliers", label: "Suppliers", icon: Truck, perm: "inventory.adjust", page: pg(L(inv, "Suppliers")) }, { to: "/inventory/import", label: "Import products", icon: FileUp, perm: "catalog.manage", page: pg(L(inv, "Import")) }]],
  ["Business", [{ to: "/customers", label: "Customers", icon: Users, perm: "sales.create", page: pg(L(cust, "Customers")) }, { to: "/credit", label: "Credit owed", icon: HandCoins, perm: "credit.collect", page: pg(L(cust, "Credit")) }, { to: "/expenses", label: "Expenses", icon: CreditCard, perm: "expenses.manage", page: pg(L(cash, "Expenses")) }, { to: "/branches", label: "Branches", icon: Building2, perm: "settings.manage", business: true, page: pg(L(adm, "Branches")) }, { to: "/team", label: "Staff", icon: UserCog, perm: "staff.manage", business: true, page: pg(L(adm, "Team")) }]],
  ["Analytics", [{ to: "/reports", label: "Reports", icon: BarChart3, perm: "reports.read", page: pg(L(ins, "Reports")) }]],
  ["System", [{ to: "/settings", label: "Settings", icon: Cog, perm: null, page: pg(L(adm, "Settings")) }, { to: "/settings/receipt", label: "Receipt design", icon: ScrollText, perm: "settings.manage", business: true, page: pg(L(adm, "ReceiptDesign")) }, { to: "/settings/audit", label: "Activity history", icon: History, perm: "audit.read", business: true, page: pg(L(adm, "Audit")) }, { to: "/settings/backups", label: "Backups", icon: DatabaseBackup, perm: "backup.export", business: true, page: pg(L(adm, "Backups")) }]],
];
const SaleDetail = L(sale, "SalePage"), CustomerDetail = L(cust, "CustomerPage");

/** The token is after #, so it is never sent in a page address or saved in server logs. */
function Setup({ token }: { token: string }) {
  const { t, refresh } = useSession(), [f, setF] = useState({ displayName: "", login: "", password: "", again: "" }), differ = !!f.again && f.again !== f.password;
  const s = useAction(async () => { await api("POST", "/auth/setup", { token, displayName: f.displayName, login: f.login, password: f.password }); history.replaceState(null, "", "/"); await refresh(); });
  return <main className="grid min-h-dvh place-content-center p-6"><form className="m-stack grid w-[min(24rem,calc(100vw-48px))] gap-4" onSubmit={(e) => { e.preventDefault(); if (!differ) void s.run(); }}><img src="/logo.png" alt="VJ Communication And Book Shop" className="mx-auto w-48 rounded-xl bg-white p-3" /><h1 className="text-2xl font-semibold">{t("Create the owner account")}</h1><p className="text-mute">{t("Choose your own username and password. This link works only once.")}</p><Alert error={s.error} />
    <Text autoFocus required label={t("Name")} value={f.displayName} onValue={(displayName) => setF({ ...f, displayName })} error={s.fields.displayName} /><Text required autoComplete="username" autoCapitalize="none" spellCheck={false} label={t("Username")} value={f.login} onValue={(login) => setF({ ...f, login })} error={s.fields.login} /><Text required type="password" autoComplete="new-password" label={t("Password")} hint="Use at least 10 characters" value={f.password} onValue={(password) => setF({ ...f, password })} error={s.fields.password} /><Text required type="password" autoComplete="new-password" label={t("Password again")} value={f.again} onValue={(again) => setF({ ...f, again })} error={differ ? "The passwords are not the same" : undefined} />
    <Button kind="primary" type="submit" busy={s.busy} disabled={differ} className="min-h-12">{t("Create account")}</Button></form></main>;
}
/** Owner's switch between the real shop and the demo. The page reloads, so nothing from one side stays on screen in the other. */
function DemoSwitch() {
  const { me, t } = useSession(), on = me!.demoMode, [ask, setAsk] = useState(false), s = useAction(async () => { await api("POST", on ? "/auth/logout" : "/auth/demo", {}); location.assign("/"); });
  if (!on && !me!.demoAvailable) return null;
  return <><button type="button" role="switch" aria-checked={on} disabled={s.busy} onClick={() => (on ? s.run() : setAsk(true))} className="flex min-h-11 items-center gap-2 rounded-lg px-2 font-medium hover:bg-canvas"><span>{t("Demo")}</span><span aria-hidden className={cx("flex h-6 w-11 items-center rounded-full p-0.5 transition-colors", on ? "bg-warn" : "bg-field")}><span className={cx("size-5 rounded-full bg-white transition-transform", on && "translate-x-5")} /></span><span className="w-7 text-left text-xs text-mute max-sm:sr-only">{on ? "ON" : "OFF"}</span></button>
    {ask && <Dialog title={t("Turn on demo mode")} onClose={() => setAsk(false)} foot={<><Button onClick={() => setAsk(false)}>{t("Back")}</Button><Button kind="primary" busy={s.busy} onClick={() => s.run()}>{t("Turn on")}</Button></>}><div className="grid gap-3"><Alert error={s.error} /><p>{t("You will see sample products and bills. Nothing you do in demo mode changes the real shop records.")}</p><p className="text-mute">{t("It applies to this device only. Do not serve real customers while it is on.")}</p></div></Dialog>}</>;
}
function Shell() {
  const { me, t, can, biz, branchId, setBranchId, lang, setLang, signOut, online } = useSession(), loc = useLocation(), nav2 = useNavigate(), [open, setOpen] = useState(false), [slim, setSlim] = useState(store.get("vj_slim") === "1");
  useEffect(() => { setOpen(false); document.getElementById("main")?.scrollTo(0, 0); }, [loc.pathname]);
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false); addEventListener("keydown", h); return () => removeEventListener("keydown", h); }, []);
  const ok = (i: Item) => !i.perm || (i.business ? biz(i.perm) : can(i.perm, "")), nav = NAV.map(([g, l]) => [g, l.filter(ok)] as const).filter(([, l]) => l.length), all = nav.flatMap(([, l]) => l), home = all[0]?.to ?? "/settings", quick = ["/app", "/pos", "/sales", "/inventory/stock"].flatMap((p) => all.filter((i) => i.to === p));
  const skip = `vj_pin_skip_${me!.id}`, [askPin, setAskPin] = useState(() => me!.freshPassword && !me!.pinSet && !me!.demoMode && !store.get(skip));
  const leave = () => { if (draft.lines && !confirm(t("The open bill is not saved. Hold it first if you need it. Lock anyway?"))) return; void signOut(); };
  // Shortcuts that work on every page. The Sell page has its own.
  const hot = useRef<(e: KeyboardEvent) => void>(() => {});
  hot.current = (e) => {
    const hit = pressed(e), to = ({ sell: "/pos", bills: "/sales", products: "/inventory/products", stock: "/inventory/stock", shifts: "/cash-sessions" } as Partial<Record<ShortcutId, string>>)[hit!];
    if (!hit || e.defaultPrevented) return;
    e.preventDefault(); if (e.repeat || document.querySelector("dialog[open]")) return;
    if (hit === "lock") { if (me!.pinSet && !me!.demoMode) leave(); }
    else if (to && to !== loc.pathname && all.some((i) => i.to === to) && (!draft.lines || confirm(t("The open bill is not saved. Hold it first if you need it. Leave anyway?")))) nav2(to);
  };
  useEffect(() => { const h = (e: KeyboardEvent) => hot.current(e); addEventListener("keydown", h); return () => removeEventListener("keydown", h); }, []);
  useEffect(() => { void import("./lib/printers").then((m) => m.warmUp()); }, []);
  if (!me!.branches.length) return <div className="grid min-h-dvh place-content-center gap-4"><Empty>{t("Your account has no branch yet. Ask the shop owner to add one.")}</Empty><Button onClick={signOut}>{t("Sign out")}</Button></div>;
  const side = (mini: boolean) => <nav aria-label={t("Main menu")} className="flex-1 overflow-y-auto px-2 pb-4">{nav.map(([g, l]) => <div key={g} className="mt-3">{!mini && <p className="px-3 pb-1 text-xs font-medium text-white/65">{t(g)}</p>}{l.map((i) => <NavLink key={i.to} to={i.to} end={i.to === "/settings"} title={mini ? t(i.label) : undefined} aria-label={mini ? t(i.label) : undefined} className={({ isActive }) => cx("flex min-h-10 items-center gap-3 rounded-lg px-3 font-medium transition-colors duration-150 max-lg:min-h-11", mini && "justify-center", isActive ? "bg-white text-navy" : "text-white/90 hover:bg-navy-2")}><i.icon className="size-[18px] shrink-0" aria-hidden />{!mini && t(i.label)}</NavLink>)}</div>)}</nav>;
  return <div className="flex h-dvh"><ConfirmPassword />{askPin && <SetPin needPassword={false} onClose={() => { store.set(skip, "1"); setAskPin(false); }} />}<a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:p-3">{t("Skip to content")}</a>
    <aside className={cx("hidden shrink-0 flex-col overflow-hidden bg-navy text-white transition-[width] duration-200 lg:flex", slim ? "w-16" : "w-60")}><div className={cx("flex h-14 items-center", slim ? "justify-center" : "justify-between pl-3 pr-2")}>{!slim && <span className="flex min-w-0 items-center gap-2.5"><img src="/icon-192.png" alt="" className="size-9 shrink-0 rounded-lg" /><span className="line-clamp-2 text-[13px] font-semibold leading-tight">{me!.business.displayName}</span></span>}<button type="button" className="grid size-10 shrink-0 place-content-center rounded-lg hover:bg-navy-2" aria-label={slim ? t("Show menu") : t("Hide menu")} onClick={() => { setSlim(!slim); store.set("vj_slim", slim ? null : "1"); }}>{slim ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}</button></div>{side(slim)}</aside>
    {open && <div className="fixed inset-0 z-40 lg:hidden"><button type="button" aria-label={t("Close")} className="m-fade absolute inset-0 bg-navy/50" onClick={() => setOpen(false)} /><div className="m-drawer absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-navy text-white"><div className="flex h-14 items-center justify-between pl-5 pr-2"><span className="flex min-w-0 items-center gap-2.5"><img src="/icon-192.png" alt="" className="size-9 shrink-0 rounded-lg" /><span className="line-clamp-2 text-[13px] font-semibold leading-tight">{me!.business.displayName}</span></span><button autoFocus type="button" aria-label={t("Close")} className="grid size-11 place-content-center" onClick={() => setOpen(false)}><X className="size-5" /></button></div>{side(false)}</div></div>}
    <div className="flex min-w-0 flex-1 flex-col"><header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-white px-3 lg:px-6"><button type="button" aria-label={t("Show menu")} className="grid size-11 shrink-0 place-content-center lg:hidden" onClick={() => setOpen(true)}><Menu className="size-5" /></button>
      <label className="flex min-w-0 items-center gap-2"><span className="sr-only">{t("Branch")}</span><Building2 className="size-4 shrink-0 text-mute max-sm:hidden" aria-hidden />{me!.branches.length > 1 ? <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="field !w-auto min-w-0 max-w-full truncate font-medium"><option value="">{t("All branches")}</option>{me!.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select> : <span className="truncate font-medium">{me!.branches[0]!.name}</span>}</label>
      {!me!.demoMode && me!.environment !== "production" && <span className="rounded-md bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn max-md:hidden">{t("Test system")}</span>}
      <div className="ml-auto flex shrink-0 items-center gap-1"><DemoSwitch /><Button kind="quiet" className="!px-2.5" lang={lang === "en" ? "si" : "en"} onClick={() => setLang(lang === "en" ? "si" : "en")}>{lang === "en" ? "සිං" : "EN"}</Button><span className="px-2 max-md:hidden">{me!.displayName}</span><Button kind="quiet" className="!px-3" aria-label={me!.pinSet ? t("Lock") : t("Sign out")} title={me!.pinSet ? t("Lock") : t("Sign out")} onClick={leave} disabled={me!.demoMode}>{me!.pinSet ? <Lock className="size-4" /> : <LogOut className="size-4" />}</Button></div></header>
      {me!.demoMode && <div role="status" className="m-rise bg-warn px-4 py-2 text-center font-semibold text-white">{t("DEMO MODE: these are not real bills. Turn it off before serving customers.")}</div>}
      {!online && <div role="alert" className="m-rise flex items-center gap-2 bg-bad px-4 py-2 font-medium text-white"><WifiOff className="size-4 shrink-0" aria-hidden />{t("No internet. Bills cannot be saved until the connection returns.")}</div>}
      <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto !outline-none"><Oops key={loc.pathname}><div className="m-page h-full"><Suspense fallback={<Loading />}><Routes>{all.map((i) => <Route key={i.to} path={i.to} element={i.page} />)}<Route path="/sales/:id" element={<SaleDetail />} /><Route path="/customers/:id" element={<CustomerDetail />} /><Route path="*" element={<Navigate to={home} replace />} /></Routes></Suspense></div></Oops></main>
      <nav aria-label={t("Quick menu")} className="grid auto-cols-fr grid-flow-col border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">{quick.map((i) => <NavLink key={i.to} to={i.to} className={({ isActive }) => cx("grid h-[60px] content-center justify-items-center gap-0.5 text-xs font-medium", isActive ? "text-brand-ink" : "text-mute")}><i.icon className="size-5" aria-hidden />{t(i.label)}</NavLink>)}<button type="button" className="grid h-[60px] content-center justify-items-center gap-0.5 text-xs font-medium text-mute" onClick={() => setOpen(true)}><Menu className="size-5" aria-hidden />{t("Menu")}</button></nav></div></div>;
}
class Oops extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  render() { return this.state.bad ? <div className="grid justify-items-center gap-3 p-10"><p>This page could not be shown. / මේ පිටුව පෙන්වන්න බැරි වුණා.</p><Button onClick={() => location.reload()}>Reload</Button></div> : this.props.children; }
}
const Root = () => { const { me } = useSession(); return me === undefined ? <div role="status" className="h-dvh bg-canvas" /> : me ? <><Shell /><Curtain /></> : location.pathname === "/setup" && location.hash.length > 20 ? <Setup token={location.hash.slice(1)} /> : <Login />; };
const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: (n, e: any) => n < 2 && (e.status === 0 || e.status >= 500) } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={qc}><SessionProvider><ToastProvider><BrowserRouter><Root /></BrowserRouter></ToastProvider></SessionProvider></QueryClientProvider>);
if ("serviceWorker" in navigator && import.meta.env.PROD) void navigator.serviceWorker.register("/sw.js");
