import { formatLKR } from "@vj/domain";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AlertCircle, Inbox, Loader2, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { api, get, type ApiFail } from "../lib/api";
import { useSession, useT } from "../lib/session";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");
export const Money = ({ v, className }: { v: number | null | undefined; className?: string }) => <span className={cx("num whitespace-nowrap", (v ?? 0) < 0 && "text-bad", className)}>{v == null ? "—" : formatLKR(v)}</span>;
export const when = (iso: string, lang = "en") => new Date(iso).toLocaleString(lang === "si" ? "si-LK" : "en-GB", { timeZone: "Asia/Colombo", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

const KIND = { primary: "bg-brand text-white hover:bg-brand-ink", plain: "border border-field bg-white hover:bg-canvas", quiet: "hover:bg-canvas text-ink", danger: "bg-bad text-white hover:brightness-90" };
export function Button({ kind = "plain", busy, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof KIND; busy?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy} className={cx("inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 font-medium m-press disabled:opacity-50", KIND[kind], className)}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{children}</button>;
}
export function Field({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; className?: string; children: (p: { id: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId(), t = useT(), note = error || hint;
  return <div className={cx("grid content-start gap-1.5", className)}><label htmlFor={id} className="font-medium">{label}</label>{children({ id, "aria-invalid": !!error, "aria-describedby": note ? `${id}-n` : undefined })}{note && <p id={`${id}-n`} className={cx("text-[13px]", error ? "text-bad" : "text-mute")}>{t(note)}</p>}</div>;
}
type TP = { label: string; error?: string; hint?: string; value: string; onValue: (v: string) => void; wrap?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value">;
export const Text = ({ label, error, hint, value, onValue, wrap, className, ...p }: TP) => <Field label={label} error={error} hint={hint} className={wrap}>{(a) => <input {...a} {...p} value={value} onChange={(e) => onValue(e.target.value)} className={cx("field", className)} />}</Field>;
export const MoneyText = (p: TP) => <Text inputMode="decimal" autoComplete="off" placeholder="0.00" {...p} className="num" />;
export const Pick = ({ label, error, hint, value, onValue, wrap, children, ...p }: { label: string; error?: string; hint?: string; value: string; onValue: (v: string) => void; wrap?: string } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value">) =>
  <Field label={label} error={error} hint={hint} className={wrap}>{(a) => <select {...a} {...p} value={value} onChange={(e) => onValue(e.target.value)} className="field">{children}</select>}</Field>;
export const Check = ({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) =>
  <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-brand" />{label}</label>;

export function Dialog({ title, onClose, children, wide, foot }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; foot?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), t = useT(), close = useRef(onClose); close.current = onClose;
  // showModal traps focus and gives it back to the opener on close.
  useEffect(() => { const d = ref.current!, from = document.activeElement as HTMLElement | null; if (!d.open) d.showModal(); return () => { d.close(); from?.focus?.(); }; }, []);
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); close.current(); }} className={cx("max-h-[92dvh] w-[calc(100vw-24px)] rounded-xl bg-white p-0 shadow-xl", wide ? "max-w-3xl" : "max-w-lg")}>
    <div className="flex max-h-[92dvh] flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-line py-2 pl-5 pr-2"><h2 id={id} className="text-base font-semibold">{title}</h2><Button kind="quiet" className="w-11 !px-0" aria-label={t("Close")} onClick={onClose}><X className="size-5" /></Button></header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      {foot && <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{foot}</footer>}
    </div>
  </dialog>;
}
export const Alert = ({ error, children }: { error?: ApiFail | Error | null; children?: ReactNode }) => { const t = useT(); return error || children ? <div role="alert" className="m-rise flex items-start gap-2 rounded-lg bg-bad-soft px-3 py-2.5 text-bad"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /><div>{children ?? t(error!.message)}</div></div> : null; };
const TONE = { good: "bg-good-soft text-good", bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", plain: "bg-canvas text-mute", brand: "bg-brand-soft text-brand-ink" };
export const Badge = ({ tone = "plain", children }: { tone?: keyof typeof TONE; children: ReactNode }) => <span className={cx("inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium", TONE[tone])}>{children}</span>;
export const Page = ({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) => { useEffect(() => { document.title = `${title} · VJ POS`; }, [title]); return <div className="m-stack mx-auto grid w-full max-w-[1400px] grid-cols-[minmax(0,1fr)] gap-4 p-4 lg:p-6"><header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-semibold">{title}</h1>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</header>{children}</div>; };
export const Empty = ({ children }: { children: ReactNode }) => <div className="grid justify-items-center gap-2 px-4 py-12 text-center text-mute"><Inbox className="size-7" aria-hidden /><p>{children}</p></div>;
export const Loading = () => { const t = useT(); return <div role="status" className="grid gap-3 p-4"><span className="sr-only">{t("Loading")}</span>{[90, 75, 82, 60].map((w) => <div key={w} className="h-5 animate-pulse rounded bg-line" style={{ width: `${w}%` }} />)}</div>; };
export const Failed = ({ error, retry }: { error: Error; retry: () => void }) => { const t = useT(); return <div className="grid justify-items-center gap-3 p-8"><Alert error={error} /><Button onClick={retry}>{t("Try again")}</Button></div>; };

export interface Col<R> { label: string; right?: boolean; cell: (r: R) => ReactNode }
export function Table<R extends { id?: string }>({ cols, rows, onRow, empty, caption }: { cols: Col<R>[]; rows: R[]; onRow?: (r: R) => void; empty: string; caption: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return <div className="overflow-x-auto"><table className="cards w-full border-collapse"><caption className="sr-only">{caption}</caption>
    <thead className="bg-canvas text-left text-[13px] text-mute"><tr>{cols.map((c, k) => <th key={k} scope="col" className={cx("whitespace-nowrap px-4 py-2.5 font-medium", c.right && "text-right")}>{c.label}</th>)}</tr></thead>
    <tbody>{rows.map((r, k) => <tr key={r.id ?? k} className={cx("border-b border-line last:border-0", onRow && "cursor-pointer hover:bg-canvas")} onClick={onRow && (() => onRow(r))}>
      {cols.map((c, n) => <td key={n} data-label={c.label} className={cx("px-4 py-2.5", c.right && "text-right")}>{n === 0 && onRow ? <button type="button" className="text-left font-medium text-brand-ink hover:underline" onClick={(e) => { e.stopPropagation(); onRow(r); }}>{c.cell(r)}</button> : c.cell(r)}</td>)}</tr>)}</tbody></table></div>;
}
/** A server list with loading, error, empty and "load more" states. */
export function List<R extends { id?: string }>({ path, k, ...p }: { path: string; k: string } & Omit<Parameters<typeof Table<R>>[0], "rows">) {
  const t = useT(), q = useInfiniteQuery({ queryKey: [k, path], initialPageParam: "", queryFn: ({ pageParam }) => api<R[]>("GET", path + (pageParam ? `${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(pageParam)}` : "")), getNextPageParam: (l) => l.meta?.nextCursor || undefined });
  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => q.refetch()} />;
  return <><Table<R> {...p} rows={q.data.pages.flatMap((x) => x.data)} />{q.hasNextPage && <div className="border-t border-line p-3 text-center"><Button busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{t("Show more")}</Button></div>}</>;
}
export const useGet = <T = any>(k: string, path: string, on = true) => useQuery({ queryKey: [k, path], queryFn: () => get<T>(path), enabled: on });
export function Load<T>({ q, children }: { q: { data?: T; isError: boolean; error: Error | null; refetch: () => unknown }; children: (d: T) => ReactNode }) {
  return q.data !== undefined ? <>{children(q.data)}</> : q.isError ? <Failed error={q.error!} retry={() => q.refetch()} /> : <Loading />;
}

const Toasts = createContext<(m: string) => void>(() => {});
export const useToast = () => useContext(Toasts);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [m, setM] = useState(""), timer = useRef(0);
  const show = useCallback((x: string) => { setM(x); clearTimeout(timer.current); timer.current = window.setTimeout(() => setM(""), Math.max(3500, x.length * 70)); }, []);
  const { t } = useSession();
  useEffect(() => { const h = (e: Event) => { const d = (e as CustomEvent<{ text: string; name: string }>).detail; show(`${t(d.text)} ${d.name}`); }; addEventListener("vj-notice", h); return () => removeEventListener("vj-notice", h); }, [show, t]);
  return <Toasts.Provider value={show}>{children}<div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 grid justify-items-center px-4 lg:bottom-6">{m && <div key={m} className="m-rise rounded-lg bg-navy px-4 py-3 font-medium text-white shadow-lg">{m}</div>}</div></Toasts.Provider>;
}
/** Branch choice inside a form. It follows the branch in the top bar. */
export function BranchPick({ value, onValue, perm }: { value: string; onValue: (v: string) => void; perm: Parameters<ReturnType<typeof useSession>["can"]>[0] }) {
  const { me, t, can } = useSession(), list = me!.branches.filter((b) => b.active && can(perm, b.id));
  useEffect(() => { if (!list.some((b) => b.id === value) && list.length === 1) onValue(list[0]!.id); });
  return <Pick label={t("Branch")} value={value} onValue={onValue} required><option value="">{t("Choose")}</option>{list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Pick>;
}
export const Search = ({ value, onValue, label }: { value: string; onValue: (v: string) => void; label: string }) => {
  const [v, setV] = useState(value), f = useRef(onValue); f.current = onValue;
  useEffect(() => { const h = setTimeout(() => f.current(v), 250); return () => clearTimeout(h); }, [v]);
  return <input type="search" aria-label={label} placeholder={label} value={v} onChange={(e) => setV(e.target.value)} className="field sm:max-w-xs" />;
};
