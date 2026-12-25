import { formatLKR, normalizePhone } from "@vj/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Download, MessageCircle, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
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
/**
 * With a bill: the phone's share sheet sends a picture of the bill and the message together, and the person picks WhatsApp and the customer there.
 * WhatsApp links cannot carry a file, so "message only" is the way that opens the typed number. Nothing is ever sent without the person pressing Send.
 */
export function WhatsApp({ phone, text, className, bill }: { phone?: string | null; text: string; className?: string; bill?: Sale }) {
  const { t } = useSession(), [open, setOpen] = useState(false);
  return <><Button className={className} onClick={() => setOpen(true)}><MessageCircle className="size-4" aria-hidden />WhatsApp</Button>{open && <Send phone={phone ?? ""} text={text} bill={bill} title={t("Send by WhatsApp")} onClose={() => setOpen(false)} />}</>;
}
function Send({ phone, text, bill, title, onClose }: { phone: string; text: string; bill?: Sale; title: string; onClose: () => void }) {
  const { t } = useSession(), toast = useToast(), [to, setTo] = useState(phone), [body, setBody] = useState(text), n = waNumber(to), [file, setFile] = useState<File | null>(null), [bad, setBad] = useState(false), sale = useRef(bill);
  // Made as soon as the window opens: a phone only allows sharing straight after a tap, so the file has to be ready by then.
  useEffect(() => { let on = true; if (sale.current) import("../lib/bill-image").then((m) => m.billImage(sale.current!)).then((f) => on && setFile(f), () => on && setBad(true)); return () => { on = false; }; }, []);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]); useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const canShare = !!file && !!navigator.canShare?.({ files: [file] });
  const save = () => { const a = document.createElement("a"); a.href = url; a.download = file!.name; a.click(); };
  const share = async () => {
    // Some phones pass on only the file. The message is copied too, so it can be pasted in the chat.
    void navigator.clipboard?.writeText(body).catch(() => {});
    try { await navigator.share({ files: [file!], text: body }); onClose(); } catch (e) { if ((e as Error).name !== "AbortError") { save(); toast(t("The bill picture was downloaded")); } }
  };
  const link = `https://wa.me/${n}?text=${encodeURIComponent(body)}`, base = "inline-flex min-h-11 items-center justify-center rounded-lg px-4 font-medium";
  const chat = n ? <a href={link} target="_blank" rel="noopener noreferrer" onClick={onClose} className={`${base} ${bill ? "border border-field bg-white hover:bg-canvas" : "bg-brand text-white hover:bg-brand-ink"}`}>{t(bill ? "Message only" : "Open WhatsApp")}</a> : <Button disabled>{t(bill ? "Message only" : "Open WhatsApp")}</Button>;
  return <Dialog title={title} onClose={onClose} foot={<>{chat}{bill && !bad && <Button kind="primary" busy={!file} disabled={!file} onClick={() => { if (canShare) void share(); else { save(); toast(t("The bill picture was downloaded")); } }}>{t(!file || canShare ? "Send bill and message" : "Download bill picture")}</Button>}</>}><div className="grid gap-4">
    {bad && <Alert>{t("The bill picture could not be made. You can still send the message.")}</Alert>}
    {url && <div className="flex items-center gap-3 rounded-lg border border-line bg-canvas p-3"><img src={url} alt={t("Bill")} className="h-28 w-20 shrink-0 rounded border border-line bg-white object-cover object-top" /><span className="min-w-0 flex-1 truncate font-medium">{file!.name}</span><Button kind="quiet" className="!px-3" aria-label={t("Download bill picture")} onClick={save}><Download className="size-4" aria-hidden /></Button></div>}
    <div className="grid gap-1.5"><label htmlFor="wa-body" className="font-medium">{t("Message")}</label><textarea id="wa-body" rows={bill ? 7 : 10} className="field py-2" value={body} onChange={(e) => setBody(e.target.value)} /></div>
    {bill && <p className="text-mute">{t(canShare || !file ? "Choose WhatsApp in the next screen, then the customer. The bill and the message go together. If the message is missing, paste it: it is already copied." : "This browser cannot attach files. Download the bill, open the chat with Message only, then attach the picture there.")}</p>}
    <Text type="tel" label={t(bill ? "WhatsApp number (for message only)" : "WhatsApp number")} value={to} onValue={setTo} error={to && !n ? "Enter a full phone number" : undefined} />{!bill && <p className="text-mute">{t("WhatsApp opens with this message. Press Send there.")}</p>}</div></Dialog>;
}
