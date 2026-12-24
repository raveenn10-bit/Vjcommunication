import { formatLKR, normalizePhone } from "@vj/domain";
import { useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Trash2 } from "lucide-react";
import { useState } from "react";
import { si } from "../lib/si";
import { api, mode, useAction } from "../lib/api";
import { useSession } from "../lib/session";
import { METHOD, type Sale } from "./receipt";
import { Alert, Button, Dialog, Text, useToast } from "./ui";

/** Owner-only delete. Records with past bills are hidden by the server instead, and the message says which happened. */
export function DeleteButton({ path, name, keys, onDone }: { path: string; name: string; keys: string[]; onDone: () => void }) {
  const { t } = useSession(), qc = useQueryClient(), toast = useToast(), [ask, setAsk] = useState(false);
  const s = useAction(async () => { const r = (await api<{ result: string }>("DELETE", path)).data; for (const k of keys) void qc.invalidateQueries({ queryKey: [k] }); toast(t(r.result === "deleted" ? "Deleted" : "It has past records, so it was hidden instead of deleted")); onDone(); });
  return <><Button className="mr-auto text-bad" onClick={() => setAsk(true)}><Trash2 className="size-4" aria-hidden />{t("Delete")}</Button>{ask && <Dialog title={t("Delete")} onClose={() => setAsk(false)} foot={<><Button onClick={() => setAsk(false)}>{t("Back")}</Button><Button kind="danger" busy={s.busy} onClick={() => s.run()}>{t("Delete")}</Button></>}><div className="grid gap-3"><Alert error={s.error} /><p className="font-medium">{name}</p><p className="text-mute">{t("If it was used on any past bill, it is hidden so that old bills stay correct.")}</p></div></Dialog>}</>;
}
/** Sri Lankan numbers become 94XXXXXXXXX; other full international numbers stay as typed. */
export const waNumber = (s: string) => { const d = normalizePhone(s); return /^0\d{9}$/.test(d) ? `94${d.slice(1)}` : /^[1-9]\d{9,14}$/.test(d) ? d : null; };
export function billText(s: Sale) {
  const t = (x: string) => (s.receipt.language === "si" ? si[x] ?? x : x), i = s.identity;
  return [...(mode.demo ? [`*DEMO - ${t("NOT A REAL BILL")}*`, ""] : []), `*${i.businessName}*`, i.address, i.phone, "", `${t("Bill no")}: ${s.invoiceNo}`, `${t("Date")}: ${new Date(s.committedAt).toLocaleString("en-GB", { timeZone: "Asia/Colombo", dateStyle: "short", timeStyle: "short" })}`, "",
    ...s.items.map((x) => `${(s.receipt.language === "si" && x.nameSi) || x.nameEn}\n  ${x.quantity} ${x.unitLabel} x ${formatLKR(x.priceMinor)} = ${formatLKR(x.grossMinor)}`), "",
    ...(s.discountMinor ? [`${t("Discount")}: -${formatLKR(s.discountMinor)}`] : []), `*${t("Total")}: LKR ${formatLKR(s.totalMinor)}*`, ...s.payments.map((p) => `${t(METHOD[p.method]!)}: ${formatLKR(p.appliedMinor)}`), ...(s.returnedMinor ? [`${t("Returned")}: ${formatLKR(s.returnedMinor)}`] : []), ...(s.receipt.footerText ? ["", s.receipt.footerText] : [])].filter((x, k, a) => x !== "" || a[k - 1] !== "").join("\n");
}
/** Opens WhatsApp with the message ready. The person still presses Send there. */
export function WhatsApp({ phone, text, className }: { phone?: string | null; text: string; className?: string }) {
  const { t } = useSession(), [open, setOpen] = useState(false), [to, setTo] = useState(phone ?? ""), [body, setBody] = useState(text), n = waNumber(to);
  return <><Button className={className} onClick={() => { setTo(phone ?? ""); setBody(text); setOpen(true); }}><MessageCircle className="size-4" aria-hidden />WhatsApp</Button>{open && <Dialog title={t("Send by WhatsApp")} onClose={() => setOpen(false)} foot={n ? <a href={`https://wa.me/${n}?text=${encodeURIComponent(body)}`} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-ink">{t("Open WhatsApp")}</a> : <Button disabled>{t("Open WhatsApp")}</Button>}><div className="grid gap-4"><Text autoFocus={!phone} type="tel" label={t("WhatsApp number")} value={to} onValue={setTo} error={to && !n ? "Enter a full phone number" : undefined} /><div className="grid gap-1.5"><label htmlFor="wa-body" className="font-medium">{t("Message")}</label><textarea id="wa-body" rows={10} className="field py-2" value={body} onChange={(e) => setBody(e.target.value)} /></div><p className="text-mute">{t("WhatsApp opens with this message. Press Send there.")}</p></div></Dialog>}</>;
}
