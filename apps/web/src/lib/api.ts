import { useCallback, useRef, useState } from "react";

export class ApiFail extends Error {
  constructor(public status: number, public code: string, message: string, public extra: any = {}) { super(message); }
  /** The server may or may not have finished: the same key must be used again. */
  get uncertain() { return this.status === 0 || this.status >= 500; }
}
/** What this page shows: the real shop or the demo. Sent with every change, so the server can refuse a stale page. */
export const mode = { demo: false };
export const newKey = () => crypto.randomUUID();
async function send<T = any>(method: string, path: string, body?: unknown, key?: string): Promise<{ data: T; meta?: any }> {
  let r: Response;
  try {
    r = await fetch(`/api/v1${path}`, { method, credentials: "same-origin", cache: "no-store", headers: { "X-VJ-Client": "1", "X-VJ-Mode": mode.demo ? "demo" : "live", ...(body !== undefined && !(body instanceof Blob) ? { "Content-Type": "application/json" } : {}), ...(method === "POST" ? { "Idempotency-Key": key ?? newKey() } : {}) }, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body) });
  } catch { throw new ApiFail(0, "OFFLINE", "No connection to the server"); }
  const j: any = await r.json().catch(() => null);
  if (!r.ok || !j) {
    if (r.status === 401 && path !== "/auth/login" && path !== "/auth/pin-login") window.dispatchEvent(new Event("vj:signed-out"));
    if (j?.error?.code === "MODE_CHANGED") setTimeout(() => location.assign("/"), 1200);
    const { code = "SERVER", message = "The server did not answer", ...extra } = j?.error ?? {};
    throw new ApiFail(r.ok ? 502 : r.status, code, message, extra);
  }
  return j;
}
/** Shown by the app when the server wants the password again. Resolves true once it was accepted. */
export const confirmer: { ask: (() => Promise<boolean>) | null } = { ask: null };
let asking: Promise<boolean> | null = null;
async function confirmed(e: unknown) {
  if (!(e instanceof ApiFail) || e.code !== "NEED_PASSWORD" || !confirmer.ask) throw e;
  asking ??= confirmer.ask().finally(() => { asking = null; });
  if (!(await asking)) throw e;
}
export async function api<T = any>(method: string, path: string, body?: unknown, key: string = newKey()): Promise<{ data: T; meta?: any }> {
  try { return await send<T>(method, path, body, key); } catch (e) { await confirmed(e); return send<T>(method, path, body, key); }
}
export const get = async <T = any>(path: string) => (await api<T>("GET", path)).data;
export const qs = (o: Record<string, string | number | undefined | null | false>) => { const s = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) s.set(k, String(v)); const t = s.toString(); return t ? `?${t}` : ""; };

/** Runs one save at a time. The idempotency key stays the same until the server gives a definite answer. */
export function useAction<A extends unknown[]>(fn: (key: string, ...a: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<ApiFail | null>(null), key = useRef(newKey()), lock = useRef(false);
  const f = useRef(fn); f.current = fn;
  const run = useCallback(async (...a: A) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try { await f.current(key.current, ...a); key.current = newKey(); }
    catch (e) { const x = e instanceof ApiFail ? e : new ApiFail(0, "CLIENT", (e as Error).message); if (!x.uncertain) key.current = newKey(); setError(x); }
    finally { lock.current = false; setBusy(false); }
  }, []);
  return { run, busy, error, setError, fields: (error?.extra.fieldErrors ?? {}) as Record<string, string> };
}
export async function download(path: string) { try { await fetchFile(path); } catch (e) { await confirmed(e); await fetchFile(path); } }
async function fetchFile(path: string) {
  const r = await fetch(`/api/v1${path}`, { credentials: "same-origin" });
  if (!r.ok) { const j: any = await r.json().catch(() => null); throw new ApiFail(r.status, j?.error?.code ?? "DOWNLOAD", j?.error?.message ?? "The file could not be downloaded"); }
  const a = document.createElement("a"), url = URL.createObjectURL(await r.blob());
  a.href = url; a.download = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "download"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage is optional */ } },
};
