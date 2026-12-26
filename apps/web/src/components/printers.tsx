import { DEFAULT_RECEIPT } from "@vj/contracts";
import { Barcode, Download, Printer, ReceiptText, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { get, store, useAction } from "../lib/api";
import { findPrinters, printDirect, setPrinter, usePrinters, type Job } from "../lib/printers";
import { useMe, useSession } from "../lib/session";
import { sample } from "../pages/sample";
import { Alert, Button, Pick, useToast } from "./ui";

/** Settings: which printer gets the bills and which gets the barcode labels. */
export function Printers() {
  const { t, biz } = useSession(), me = useMe(), toast = useToast(), chosen = usePrinters(), [list, setList] = useState<string[] | null>(null), [help, setHelp] = useState(false);
  const find = useAction(async (_k, quiet?: boolean) => { try { setList(await findPrinters()); setHelp(false); } catch { setHelp(true); if (!quiet) throw new Error("QZ Tray was not found on this computer. Follow the steps below, then try again."); } });
  useEffect(() => { if (chosen.bill || chosen.label) void find.run(true); }, []);
  const test = useAction(async (_k, job: Job) => {
    const ok = await printDirect(job, async () => {
      if (job === "label") { const { labelSheet } = await import("../lib/label-image"), size = store.get("vj_label") === "40x20" ? "40x20" : "30x15"; return [await labelSheet({ nameEn: "TEST LABEL", nameSi: "", priceMinor: 10000 }, "2000000000008", { size, price: true, shop: true, si: false }, me.business.displayName, 1)]; }
      const own = biz("settings.manage") ? await get<any[]>("/receipt-templates").then((x) => x[0]?.versions.find((v: any) => v.id === x[0].activeVersionId)?.config).catch(() => null) : null, config = own ?? DEFAULT_RECEIPT;
      return [await (await import("../lib/bill-image")).billSheet(sample(me, { ...config, paper: config.paper === "A4" ? "80" : config.paper }), false)];
    });
    if (ok) toast(t("Sent to the printer"));
  });
  const row = (job: Job, icon: React.ReactNode, label: string) => { const now = chosen[job], all = now && !list?.includes(now) ? [now, ...(list ?? [])] : list ?? [];
    return <div className="grid gap-2 border-t border-line pt-4"><div className="flex items-end gap-2">{icon}<div className="min-w-0 flex-1"><Pick label={t(label)} value={now} onValue={(v) => setPrinter(job, v)}><option value="">{t("Ask every time (print window)")}</option>{all.map((p) => <option key={p} value={p}>{p}{list && !list.includes(p) ? ` (${t("not found")})` : ""}</option>)}</Pick></div></div>
      {now && <Button className="justify-self-start" busy={test.busy} onClick={() => test.run(job)}><Printer className="size-4" aria-hidden />{t(job === "bill" ? "Test bill" : "Test label")}</Button>}</div>; };
  return <section className="panel grid gap-4 p-4"><div><h2 className="font-semibold">{t("Printers")}</h2><p className="mt-1 text-mute">{t("Choose once which printer gets the bills and which gets the barcode labels. After that they print straight away. Saved on this computer only.")}</p></div>
    <Alert error={find.error} />{(list || chosen.bill || chosen.label) && <>{row("bill", <ReceiptText className="mb-3 size-5 shrink-0 text-brand" aria-hidden />, "Bill printer")}{row("label", <Barcode className="mb-3 size-5 shrink-0 text-brand" aria-hidden />, "Barcode label printer")}</>}
    <div className="flex flex-wrap gap-2"><Button kind={list ? "plain" : "primary"} busy={find.busy} onClick={() => find.run()}><RefreshCw className="size-4" aria-hidden />{t(list ? "Look for printers again" : "Find printers")}</Button><Button kind="quiet" aria-expanded={help} onClick={() => setHelp(!help)}>{t("First-time setup")}</Button></div>
    {help && <ol className="m-rise grid list-decimal gap-3 rounded-lg bg-canvas p-4 pl-9">
      <li>{t("Install QZ Tray on this computer. It is free.")} <a className="font-medium text-brand-ink underline" href="https://qz.io/download/" target="_blank" rel="noopener noreferrer">qz.io/download</a></li>
      <li>{t("Download this file and copy it into the QZ Tray folder. Keep its name.")} <code className="num whitespace-nowrap rounded bg-white px-1.5 py-0.5">{String.raw`C:\Program Files\QZ Tray`}</code> <a className="inline-flex items-center gap-1 font-medium text-brand-ink underline" href="/api/v1/print/certificate" download="override.crt"><Download className="size-4" aria-hidden />override.crt</a></li>
      <li>{t("Close QZ Tray (the green icon near the clock, then Exit) and open it again.")}</li><li>{t("Press Find printers. If the browser asks to connect to this computer, choose Allow.")}</li></ol>}</section>;
}
/** Says where the labels will go, right where they are printed. */
export function PrinterNote({ job, children }: { job: Job; children: React.ReactNode }) {
  const { t } = useSession(), name = usePrinters()[job];
  return <p className="text-mute">{name ? <>{t(job === "bill" ? "Bill printer" : "Barcode label printer")}: <b className="text-ink">{name}</b></> : children} <Link to="/settings" className="font-medium text-brand-ink underline">{t(name ? "Change printer" : "Choose the printer once in Settings")}</Link></p>;
}
