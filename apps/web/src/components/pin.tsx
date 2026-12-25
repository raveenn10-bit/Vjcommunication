import { Delete, Lock, LockOpen } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiFail, confirmer, useAction } from "../lib/api";
import { useSession } from "../lib/session";
import { buzz } from "./auth-scene";
import { Alert, Button, cx, Dialog, Text, useToast } from "./ui";

export interface Person { id: string; name: string }
/** The fourth digit opens the lock; there is no button to press. Works with taps and with the keyboard. */
export function PinPad({ people, who, setWho, onPassword, onOpen }: { people: Person[]; who: Person | null; setWho: (p: Person | null) => void; onPassword: () => void; onOpen: () => void }) {
  const { t, refresh } = useSession(), [pin, setPin] = useState(""), [state, setState] = useState<"" | "busy" | "bad" | "open">(""), [note, setNote] = useState(""), busy = useRef(false);
  const send = useCallback(async (p: string) => {
    if (busy.current || !who) return;
    busy.current = true; setState("busy"); setNote("");
    try { await api("POST", "/auth/pin-login", { userId: who.id, pin: p }); setState("open"); setTimeout(onOpen, 160); setTimeout(() => void refresh(), 420); }
    catch (e) {
      const x = e as ApiFail;
      setState("bad"); setPin(""); buzz([28, 40, 28]); busy.current = false;
      if (x.code === "PIN_OFF") { onPassword(); return; }
      setNote(x.code === "BAD_PIN" ? `${t("Wrong PIN")}. ${t("Tries left")}: ${x.extra.left}` : t(x.message));
    }
  }, [who, onPassword, onOpen, refresh, t]);
  const press = useCallback((d: string) => { if (busy.current) return; buzz(8); setState(""); setPin((p) => (d === "back" ? p.slice(0, -1) : p.length < 4 ? p + d : p)); }, []);
  useEffect(() => { if (pin.length === 4) void send(pin); }, [pin, send]);
  useEffect(() => {
    if (!who) return;
    const h = (e: KeyboardEvent) => { if (e.ctrlKey || e.metaKey || e.altKey) return; if (/^\d$/.test(e.key)) press(e.key); else if (e.key === "Backspace") press("back"); };
    addEventListener("keydown", h); return () => removeEventListener("keydown", h);
  }, [who, press]);
  const initial = (p: Person) => <span aria-hidden>{p.name.trim().slice(0, 1).toUpperCase()}</span>;
  if (!who) return <div className="auth-stack">{people.map((p) => <button key={p.id} type="button" className="auth-person" onClick={() => setWho(p)}>{initial(p)}{p.name}</button>)}<button type="button" className="auth-link justify-self-center" onClick={onPassword}>{t("Use a password")}</button></div>;
  const open = state === "open", Icon = open ? LockOpen : Lock;
  return <div className="auth-stack auth-pin" data-state={state || undefined}><div className="auth-avatar">{initial(who)}<b className={open ? "m-unlock" : ""}><Icon className="size-3.5" aria-hidden /></b></div>
    <div key={state === "bad" ? "bad" : "dots"} role="status" aria-label={`${pin.length} / 4`} className={cx("auth-dots", state === "bad" && "m-shake")}>{[0, 1, 2, 3].map((k) => <i key={k} data-on={open || k < pin.length || undefined} style={{ transitionDelay: open ? `${k * 35}ms` : undefined }} />)}</div>
    <p role="alert" className="min-h-5 text-center font-medium text-bad">{note}</p>
    <div className="auth-keys">{["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"].map((d, k) => d === "" ? <span key={k} /> : <button key={k} type="button" disabled={state === "busy" || open} aria-label={d === "back" ? t("Delete") : d} onClick={() => press(d)}>{d === "back" ? <Delete className="size-6" aria-hidden /> : d}</button>)}</div>
    <div className="flex justify-center gap-6">{people.length > 1 && <button type="button" className="auth-link" onClick={() => { setWho(null); setPin(""); setNote(""); }}>{t("Someone else")}</button>}<button type="button" className="auth-link" onClick={onPassword}>{t("Use a password")}</button></div></div>;
}
export function SetPin({ onClose, needPassword }: { onClose: () => void; needPassword: boolean }) {
  const { t, refresh } = useSession(), toast = useToast(), [a, setA] = useState(""), [b, setB] = useState(""), [pw, setPw] = useState(""), differ = b.length === 4 && a !== b, four = (v: string) => v.replace(/\D/g, "").slice(0, 4);
  const s = useAction(async () => { await api("POST", "/auth/pin", { pin: a, password: pw }); await refresh(); toast(t("PIN set. Next time, enter only these 4 digits.")); onClose(); });
  return <Dialog title={t("Set a 4-digit PIN")} onClose={onClose} foot={<><Button onClick={onClose}>{t("Not now")}</Button><Button kind="primary" type="submit" form="pin" busy={s.busy} disabled={a.length !== 4 || a !== b || (needPassword && !pw)}>{t("Save PIN")}</Button></>}><form id="pin" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void s.run(); }}><p>{t("On this device you can then open the system with only 4 digits. Other devices still ask for the password.")}</p><Alert error={s.error} />
    {needPassword && <Text autoFocus type="password" autoComplete="current-password" label={t("Your password")} value={pw} onValue={setPw} error={s.fields.password} />}<Text autoFocus={!needPassword} type="password" inputMode="numeric" autoComplete="off" label={t("New PIN")} value={a} onValue={(v) => setA(four(v))} error={s.fields.pin} className="num text-center !text-2xl tracking-[0.5em]" /><Text type="password" inputMode="numeric" autoComplete="off" label={t("PIN again")} value={b} onValue={(v) => setB(four(v))} error={differ ? "The PINs are not the same" : undefined} className="num text-center !text-2xl tracking-[0.5em]" /></form></Dialog>;
}
/** Asks for the password before backups, staff and role changes, then the interrupted action carries on. */
export function ConfirmPassword() {
  const { t } = useSession(), [done, setDone] = useState<((ok: boolean) => void) | null>(null), [pw, setPw] = useState("");
  useEffect(() => { confirmer.ask = () => new Promise<boolean>((r) => { setPw(""); setDone(() => r); }); return () => { confirmer.ask = null; }; }, []);
  const end = (ok: boolean) => { done?.(ok); setDone(null); setPw(""); }, s = useAction(async () => { await api("POST", "/auth/confirm", { password: pw }); end(true); });
  return done && <Dialog title={t("Enter your password to continue")} onClose={() => end(false)} foot={<><Button onClick={() => end(false)}>{t("Back")}</Button><Button kind="primary" type="submit" form="confirm" busy={s.busy} disabled={!pw}>{t("Continue")}</Button></>}><form id="confirm" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void s.run(); }}><p>{t("This protects backups, staff accounts and permissions, even when the screen is unlocked.")}</p><Alert error={s.error} /><Text autoFocus type="password" autoComplete="current-password" label={t("Your password")} value={pw} onValue={setPw} error={s.fields.password} /></form></Dialog>;
}
