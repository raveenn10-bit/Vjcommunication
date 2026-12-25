import { Delete, Lock, LockOpen } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiFail, confirmer, useAction } from "../lib/api";
import { useSession } from "../lib/session";
import { Alert, Button, cx, Dialog, Text, useToast } from "./ui";

export interface Person { id: string; name: string }
/** The fourth digit opens the lock; there is no button to press. Works with taps and with the keyboard. */
export function PinPad({ people, onPassword }: { people: Person[]; onPassword: () => void }) {
  const { t, refresh } = useSession(), [who, setWho] = useState<Person | null>(people.length === 1 ? people[0]! : null), [pin, setPin] = useState(""), [state, setState] = useState<"" | "busy" | "bad" | "open">(""), [note, setNote] = useState(""), busy = useRef(false);
  const send = useCallback(async (p: string) => {
    if (busy.current || !who) return;
    busy.current = true; setState("busy"); setNote("");
    try { await api("POST", "/auth/pin-login", { userId: who.id, pin: p }); setState("open"); setTimeout(() => void refresh(), 260); }
    catch (e) {
      const x = e as ApiFail;
      setState("bad"); setPin(""); busy.current = false;
      if (x.code === "PIN_OFF") { onPassword(); return; }
      setNote(x.code === "BAD_PIN" ? `${t("Wrong PIN")}. ${t("Tries left")}: ${x.extra.left}` : t(x.message));
    }
  }, [who, onPassword, refresh, t]);
  const press = useCallback((d: string) => { if (busy.current) return; setState(""); setPin((p) => (d === "back" ? p.slice(0, -1) : p.length < 4 ? p + d : p)); }, []);
  useEffect(() => { if (pin.length === 4) void send(pin); }, [pin, send]);
  useEffect(() => {
    if (!who) return;
    const h = (e: KeyboardEvent) => { if (e.ctrlKey || e.metaKey || e.altKey) return; if (/^\d$/.test(e.key)) press(e.key); else if (e.key === "Backspace") press("back"); };
    addEventListener("keydown", h); return () => removeEventListener("keydown", h);
  }, [who, press]);
  if (!who) return <div className="m-stack grid w-[min(20rem,calc(100vw-48px))] gap-3"><h1 className="mb-1 text-center text-xl font-semibold">{t("Who is signing in?")}</h1>{people.map((p) => <Button key={p.id} className="min-h-14 !justify-start text-base" onClick={() => setWho(p)}><span className="grid size-9 place-content-center rounded-full bg-brand-soft font-semibold text-brand-ink" aria-hidden>{p.name.slice(0, 1).toUpperCase()}</span>{p.name}</Button>)}<button type="button" className="min-h-11 text-brand-ink hover:underline" onClick={onPassword}>{t("Use a password")}</button></div>;
  const open = state === "open", Icon = open ? LockOpen : Lock;
  return <div className="m-stack grid w-[min(19rem,calc(100vw-48px))] justify-items-center gap-4"><div className={cx("grid size-14 place-content-center rounded-full transition-colors duration-200", open ? "bg-good-soft text-good" : "bg-brand-soft text-brand-ink")}><Icon className={cx("size-7", open && "m-unlock")} aria-hidden /></div>
    <div className="text-center"><h1 className="text-xl font-semibold">{who.name}</h1><p className="text-mute">{t("Enter your 4-digit PIN")}</p></div>
    <div key={state === "bad" ? "bad" : "dots"} role="status" aria-label={`${pin.length} / 4`} className={cx("flex h-6 items-center gap-4", state === "bad" && "m-shake")}>{[0, 1, 2, 3].map((k) => <span key={k} className={cx("size-4 rounded-full border-2 transition-all duration-100", open ? "border-good bg-good" : k < pin.length ? "scale-110 border-brand bg-brand" : state === "bad" ? "border-bad" : "border-field")} />)}</div>
    <p role="alert" className="min-h-5 text-center font-medium text-bad">{note}</p>
    <div className="grid grid-cols-3 gap-3">{["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"].map((d, k) => d === "" ? <span key={k} /> : <button key={k} type="button" disabled={state === "busy" || open} aria-label={d === "back" ? t("Delete") : d} onClick={() => press(d)} className="m-press grid size-[4.5rem] touch-manipulation select-none place-content-center rounded-full border border-line bg-white text-2xl font-medium hover:bg-brand-soft active:bg-brand-soft">{d === "back" ? <Delete className="size-6" /> : d}</button>)}</div>
    <div className="flex gap-6">{people.length > 1 && <button type="button" className="min-h-11 text-brand-ink hover:underline" onClick={() => { setWho(null); setPin(""); setNote(""); }}>{t("Someone else")}</button>}<button type="button" className="min-h-11 text-brand-ink hover:underline" onClick={onPassword}>{t("Use a password")}</button></div></div>;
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
