import { ArrowRight, Eye, EyeOff, Loader2, LockKeyhole, UserRound, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useId, useState, type InputHTMLAttributes } from "react";
import { AuthScene, buzz, curtain } from "../components/auth-scene";
import { PinPad, type Person } from "../components/pin";
import { Alert } from "../components/ui";
import { api, useAction } from "../lib/api";
import { useSession } from "../lib/session";

function LineField({ icon: Icon, label, value, onValue, type = "text", ...p }: { icon: LucideIcon; label: string; value: string; onValue: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const { t } = useSession(), id = useId(), [show, setShow] = useState(false), secret = type === "password";
  return <div className="auth-field" data-filled={!!value || undefined}><Icon className="auth-field-icon" aria-hidden /><input {...p} id={id} type={secret && show ? "text" : type} value={value} onChange={(e) => onValue(e.target.value)} placeholder=" " /><label htmlFor={id}>{label}</label><i aria-hidden />
    {secret && <button type="button" aria-pressed={show} aria-label={t(show ? "Hide characters" : "Show characters")} onClick={() => setShow(!show)}>{show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}</button>}</div>;
}
export default function Login() {
  const { t, lang, setLang } = useSession(), [people, setPeople] = useState<Person[] | null>(null), [byPassword, setByPassword] = useState(false), [who, setWho] = useState<Person | null>(null), [leaving, setLeaving] = useState(false);
  useEffect(() => { document.title = "VJ POS"; api<Person[]>("GET", "/auth/device").then((x) => { setPeople(x.data); if (x.data.length === 1) setWho(x.data[0]!); }, () => setPeople([])); }, []);
  const pin = !!people?.length && !byPassword, toPassword = useCallback(() => setByPassword(true), []), leave = useCallback(() => { curtain.due = true; buzz(18); setLeaving(true); }, []);
  const heading = pin ? (who ? who.name : t("Who is signing in?")) : t("Welcome back"), sub = pin ? (who ? t("Enter your 4-digit PIN") : undefined) : t("Billing, stock and daily sales for every branch.");
  return <AuthScene mode={pin ? "pin" : "login"} heading={people ? heading : ""} sub={people ? sub : undefined} leaving={leaving} corner={<button type="button" lang={lang === "en" ? "si" : "en"} onClick={() => setLang(lang === "en" ? "si" : "en")}>{lang === "en" ? "සිංහල" : "English"}</button>}>
    {!people ? null : pin ? <PinPad people={people} who={who} setWho={setWho} onPassword={toPassword} onOpen={leave} /> : <PasswordForm back={people.length ? () => setByPassword(false) : undefined} onOpen={leave} />}</AuthScene>;
}
function PasswordForm({ back, onOpen }: { back?: () => void; onOpen: () => void }) {
  const { t, refresh } = useSession(), [login, setLogin] = useState(""), [pw, setPw] = useState(""), [help, setHelp] = useState(false), [fails, setFails] = useState(0);
  const s = useAction(async () => { await api("POST", "/auth/login", { login, password: pw }); onOpen(); await new Promise((r) => setTimeout(r, 240)); await refresh(); });
  useEffect(() => { if (s.error) { buzz([28, 40, 28]); setFails((n) => n + 1); } }, [s.error]);
  return <form className="auth-stack" onSubmit={(e) => { e.preventDefault(); void s.run(); }}>{s.error && <div key={fails} className="auth-error"><Alert error={s.error} /></div>}
    <LineField icon={UserRound} label={t("Username")} autoFocus required autoComplete="username" autoCapitalize="none" spellCheck={false} value={login} onValue={setLogin} /><LineField icon={LockKeyhole} label={t("Password")} type="password" required autoComplete="current-password" value={pw} onValue={setPw} />
    <div className="flex justify-end"><button type="button" aria-expanded={help} className="auth-link" onClick={() => setHelp(!help)}>{t("Forgot your password?")}</button></div>{help && <p role="status" className="m-rise text-mute">{t("Ask the shop owner to set a new password for you on the Staff page.")}</p>}
    <button type="submit" disabled={s.busy} aria-busy={s.busy} className="auth-go"><span>{t("Sign in")}</span>{s.busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ArrowRight className="size-5" aria-hidden />}</button>
    {back && <button type="button" className="auth-link justify-self-center" onClick={back}>{t("Use a PIN")}</button>}</form>;
}
