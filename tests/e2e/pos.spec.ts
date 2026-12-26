import { expect, test, type Page } from "@playwright/test";
// Needs fresh demo data: pnpm db:reset && pnpm build
const PW = "demo-password-1";
async function signIn(page: Page, who: string) {
  await page.goto("/"); await page.getByLabel("Username").fill(who); await page.getByLabel("Password").fill(PW); await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("navigation", { name: /menu/i }).first()).toBeVisible();
}
async function shift(page: Page) {
  await expect(page.getByRole("button", { name: /HB Pencil/ }).first()).toBeVisible();
  const open = page.getByRole("button", { name: "Open shift" });
  if (await open.first().isVisible().catch(() => false)) { await open.first().click(); await page.getByLabel(/Cash in the drawer/).fill("5000"); await page.getByRole("dialog").getByRole("button", { name: "Open shift" }).click(); await expect(page.getByRole("dialog")).toBeHidden(); }
}
test("cashier scans, sells and prints using the keyboard", async ({ page }) => {
  await page.addInitScript(() => { (window as any).printed = []; window.print = () => (window as any).printed.push(document.getElementById("print-root")!.innerText); });
  await signIn(page, "cashier"); await expect(page).toHaveURL(/\/pos$/); await shift(page);
  const box = page.getByRole("searchbox"); await box.click();
  await page.keyboard.type("2000000000060", { delay: 5 }); await page.keyboard.press("Enter");
  const bill = page.getByRole("region", { name: "Bill" }); await expect(bill.getByText("Ballpoint Pen Blue")).toBeVisible();
  await page.keyboard.type("2000000000060", { delay: 5 }); await page.keyboard.press("Enter");
  await expect(bill.getByLabel(/^Quantity/)).toHaveValue("2");
  await page.keyboard.type("9999999999999"); await page.keyboard.press("Enter"); await expect(page.getByRole("alert")).toContainText("No product has this barcode");
  await page.keyboard.press("F9"); await page.getByLabel("Cash received").fill("100");
  await expect(page.getByRole("dialog")).toContainText("30.00"); await page.keyboard.press("Enter");
  await expect(page.getByText("Bill saved")).toBeVisible(); await page.getByRole("button", { name: "Print receipt" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).printed.length)).toBe(1);
  const text = await page.evaluate(() => (window as any).printed[0]); expect(text).toContain("70.00"); expect(text).toContain("MAIN-");
});
test("Enter pressed before the prices arrive still completes the sale once", async ({ page }) => {
  await signIn(page, "cashier"); await shift(page);
  await page.route("**/sales/quote", async (r) => { await new Promise((k) => setTimeout(k, 1500)); await r.continue(); });
  let posts = 0; page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/api/v1/sales")) posts++; });
  await page.getByRole("button", { name: /HB Pencil/ }).first().click(); await page.keyboard.press("F9"); await page.getByLabel("Cash received").fill("50"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
  await expect(page.getByText("Bill saved")).toBeVisible(); expect(posts).toBe(1);
});
test("a lost connection never shows a false success and never doubles the bill", async ({ page }) => {
  await signIn(page, "cashier"); await shift(page);
  await page.getByRole("button", { name: /HB Pencil/ }).first().click(); await page.keyboard.press("F9");
  await expect(page.getByRole("button", { name: "Complete sale" })).toBeEnabled();
  let posts = 0;
  // The server saves the bill but the answer is lost.
  await page.route("**/api/v1/sales", async (r) => { if (r.request().method() === "POST") { posts++; await r.fetch(); await r.abort(); } else await r.continue(); });
  await page.route("**/sales/by-key/**", (r) => r.abort());
  await page.getByRole("button", { name: "Complete sale" }).click();
  await expect(page.getByText("Checking the last bill")).toBeVisible(); await expect(page.getByText("Bill saved")).toBeHidden();
  await page.unroute("**/sales/by-key/**"); await page.reload();
  await expect(page.getByText("Bill saved")).toBeVisible(); expect(posts).toBe(1);
});
test("holds a bill and opens it again", async ({ page }) => {
  await signIn(page, "cashier"); await shift(page);
  await page.getByRole("button", { name: /HB Pencil/ }).first().click(); await page.keyboard.press("F6"); await page.getByLabel("Note for this bill").fill("Blue bag"); await page.keyboard.press("Enter");
  await expect(page.getByText("Scan or choose a product to start")).toBeVisible(); await page.keyboard.press("F6");
  await page.getByRole("listitem").filter({ hasText: "Blue bag" }).getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("region", { name: "Bill" }).getByText("HB Pencil")).toBeVisible();
});
test("manager returns an item", async ({ page }) => {
  await signIn(page, "manager"); await page.goto("/pos"); await shift(page); await page.goto("/sales");
  await page.getByRole("button", { name: /MAIN-/ }).first().click(); await page.getByRole("button", { name: "Return items" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel("Quantity").first().selectOption("1"); await d.getByLabel("Reason").fill("Faulty"); await d.getByRole("button", { name: "Save return" }).click();
  await expect(page.getByRole("main").getByText(/Return MAIN-RET-/)).toBeVisible();
});
for (const [size, w, h] of [["30x15", 30, 15], ["40x20", 40, 20]] as const) test(`prints ${size} mm barcode labels, one on each page`, async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { const r = document.getElementById("print-root")!; (window as any).out = { html: r.innerHTML, css: [...document.querySelectorAll("style")].map((s) => s.textContent).join(""), n: r.querySelectorAll(".label").length }; }; });
  await signIn(page, "owner"); await page.evaluate(() => localStorage.setItem("vj_branch", "b1")); await page.goto("/inventory/labels");
  await page.getByLabel("Label size").selectOption(size); const box = page.getByRole("searchbox");
  await box.fill("2000000000060"); await box.press("Enter"); await expect(page.locator(".label").filter({ hasText: "Ballpoint Pen Blue" })).toBeVisible(); await expect(box).toHaveValue("");
  await box.fill("PH-GLS"); await box.press("Enter"); const make = page.getByRole("button", { name: "Create barcode" }), made = page.locator(".label").filter({ hasText: "20000001" });
  await expect(make.or(made).first()).toBeVisible(); if (await make.isVisible()) await make.click(); await expect(made).toBeVisible();
  await page.getByLabel("Labels", { exact: true }).first().fill("3"); await page.getByRole("button", { name: /^Print/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).out?.n)).toBe(4);
  const css = await page.evaluate(() => (window as any).out.css); expect(css).toContain(`@page{size:${w}mm ${h}mm;margin:0}`);
  if (process.env.PDF) { const html = await page.evaluate(() => (window as any).out.html), href = await page.evaluate(() => (document.querySelector("link[rel=stylesheet]") as HTMLLinkElement).href);
    await page.setContent(`<link rel="stylesheet" href="${href}"><style>@page{size:${w}mm ${h}mm;margin:0}</style><div id="print-root">${html}</div>`, { waitUntil: "networkidle" }); await page.pdf({ path: `${process.env.PDF}/${size}.pdf`, preferCSSPageSize: true, printBackground: true }); }
});
test("owner edits a bill, sends it by WhatsApp and cancels it", async ({ page }) => {
  await signIn(page, "owner"); await page.evaluate(() => localStorage.setItem("vj_branch", "b1")); await page.goto("/pos"); await shift(page);
  await page.getByRole("button", { name: /HB Pencil/ }).first().click(); await page.keyboard.press("F9"); await page.getByRole("button", { name: "Complete sale" }).click(); await page.getByRole("link", { name: "View bill" }).click();
  await page.getByRole("button", { name: "WhatsApp" }).click(); await page.getByLabel(/^WhatsApp number/).fill("071 234 5678");
  const got = page.waitForEvent("download"); await page.getByRole("button", { name: "Download bill picture" }).first().click(); expect((await got).suggestedFilename()).toMatch(/^MAIN-\d+\.png$/);
  const href = await page.getByRole("link", { name: "Message only" }).getAttribute("href"); expect(href).toMatch(/^https:\/\/wa\.me\/94712345678\?text=/); expect(decodeURIComponent(href!)).toContain("HB Pencil"); await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Edit bill" }).click(); await page.getByLabel("Reason").fill("Wrong quantity"); await page.getByRole("button", { name: "Cancel and open again" }).click();
  const bill = page.getByRole("region", { name: "Bill" }); await expect(bill.getByText("HB Pencil")).toBeVisible(); await bill.getByLabel(/^Quantity/).fill("3"); await page.keyboard.press("F9"); await page.getByRole("button", { name: "Complete sale" }).click(); await page.getByRole("link", { name: "View bill" }).click();
  await page.getByRole("button", { name: "Cancel bill" }).click(); await page.getByLabel("Reason").fill("Test"); await page.getByRole("dialog").getByRole("button", { name: "Cancel bill" }).click();
  await expect(page.getByRole("main").getByText(/Return MAIN-RET-/)).toBeVisible(); await expect(page.getByRole("button", { name: "Edit bill" })).toBeHidden();
});
test("makes a different new barcode for every product in a category", async ({ page }) => {
  await signIn(page, "owner"); await page.evaluate(() => localStorage.setItem("vj_branch", "b1")); await page.goto("/inventory/labels");
  await page.getByLabel("Choose by category").selectOption({ label: "School Items" }); await page.getByRole("button", { name: "Add all of these" }).click(); await expect(page.locator(".label")).toHaveCount(5);
  const codes = () => page.locator(".label svg").evaluateAll((s) => s.map((x) => x.getAttribute("aria-label"))), before = await codes();
  await page.getByRole("button", { name: "New barcodes for all" }).click(); await page.getByRole("button", { name: /Make new barcodes/ }).click(); await expect(page.getByRole("dialog")).toBeHidden();
  const after = await codes(); expect(new Set([...before, ...after]).size).toBe(10); expect(after.every((c) => /^2\d{7}$/.test(c!))).toBe(true);
});
test("a cashier sets a PIN, locks, and opens again with 4 digits", async ({ page }) => {
  await page.goto("/"); await page.getByLabel("Username").fill("cashier"); await page.getByLabel("Password").fill(PW); await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("New PIN").fill("2580"); await page.getByLabel("PIN again").fill("2580"); await page.getByRole("button", { name: "Save PIN" }).click(); await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Lock", exact: true }).click(); await expect(page.getByText("Enter your 4-digit PIN")).toBeVisible();
  await page.keyboard.type("1357"); await expect(page.getByText(/Wrong PIN/)).toContainText("4");
  if (process.env.SHOTS) { await page.setViewportSize({ width: 390, height: 844 }); for (const d of "25") await page.getByRole("button", { name: d, exact: true }).click(); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/pin.png` }); for (const d of "80") await page.getByRole("button", { name: d, exact: true }).click(); }
  else for (const d of "2580") await page.getByRole("button", { name: d, exact: true }).click();
  await expect(page.getByRole("searchbox")).toBeVisible(); await page.reload(); await expect(page.getByRole("searchbox")).toBeVisible();
});
test("an owner who came in with a PIN must give the password for a backup", async ({ page }) => {
  await page.goto("/"); await page.getByLabel("Username").fill("owner"); await page.getByLabel("Password").fill(PW); await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("New PIN").fill("2580"); await page.getByLabel("PIN again").fill("2580"); await page.getByRole("button", { name: "Save PIN" }).click(); await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Lock", exact: true }).click(); await expect(page.getByText("Enter your 4-digit PIN")).toBeVisible(); await page.keyboard.type("2580"); await expect(page.locator("#main")).toBeVisible();
  await page.goto("/settings/backups"); await page.getByRole("button", { name: "Create backup" }).click();
  const d = page.getByRole("dialog"); await d.getByLabel("Your password").fill(PW); await d.getByRole("button", { name: "Continue" }).click(); await expect(d).toBeHidden();
  const file = page.waitForEvent("download"); await page.getByRole("button", { name: "Download" }).first().click(); expect((await file).suggestedFilename()).toMatch(/^vj-backup-/);
});
test("owner switches demo mode on and off; demo bills stay out of the real records", async ({ page }) => {
  await signIn(page, "owner"); await page.evaluate(() => localStorage.setItem("vj_branch", "b1")); await page.goto("/pos");
  const bills = async () => page.evaluate(async () => { const r = await fetch("/api/v1/sales?limit=100&q=MAIN"); return ((await r.json()) as any).data[0].invoiceNo as string; }), before = await bills();
  await page.getByRole("switch", { name: /Demo/ }).click(); await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByText(/DEMO MODE/)).toBeVisible(); await page.goto("/pos"); await shift(page);
  await page.getByRole("button", { name: /HB Pencil/ }).first().click(); await page.keyboard.press("F9"); await page.getByRole("button", { name: "Complete sale" }).click(); await page.getByRole("link", { name: "View bill" }).click();
  await expect(page.locator(".receipt").getByText(/NOT A REAL BILL/)).toBeVisible();
  await page.getByRole("switch", { name: /Demo/ }).click(); await expect(page.getByText(/DEMO MODE/)).toBeHidden(); await expect(page.getByRole("switch", { name: /Demo/ })).toHaveAttribute("aria-checked", "false");
  expect(await bills()).toBe(before);
});
const ROUTES = ["/app", "/pos", "/sales", "/cash-sessions", "/inventory/products", "/inventory/stock", "/inventory/labels", "/inventory/categories", "/inventory/purchases", "/inventory/suppliers", "/inventory/import", "/customers", "/customers/cu1", "/credit", "/expenses", "/branches", "/team", "/reports", "/settings", "/settings/receipt", "/settings/audit", "/settings/backups"];
for (const width of [360, 768, 1024, 1440]) test(`every owner page fits ${width}px in English and Sinhala`, async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "owner"); errors.length = 0;
  for (const lang of ["en", "si"]) { await page.evaluate((l) => { localStorage.setItem("vj_lang", l); localStorage.setItem("vj_branch", "b1"); }, lang);
    for (const r of ROUTES) { await page.goto(r); await page.waitForLoadState("networkidle"); await expect(page.locator("#main h1").first()).toBeAttached();
      const over = await page.evaluate(() => { const m = document.getElementById("main")!; return Math.max(document.documentElement.scrollWidth - innerWidth, m.scrollWidth - m.clientWidth); }); expect(over, `${r} ${lang}`).toBeLessThanOrEqual(0);
      if (process.env.SHOTS && (width === 360 || width === 1440)) await page.screenshot({ path: `${process.env.SHOTS}/${width}-${lang}${r.replaceAll("/", "_")}.png` }); } }
  expect(errors).toEqual([]);
});

test("shares a picture of the bill together with the message", async ({ page }) => {
  await page.addInitScript(() => { (navigator as any).canShare = () => true; (navigator as any).share = async (d: any) => { const f = d.files[0], b = new Uint8Array(await f.arrayBuffer()); (window as any).sent = { name: f.name, type: f.type, text: d.text, size: b.length }; }; });
  await signIn(page, "manager"); await page.goto("/sales"); await page.getByRole("button", { name: /MAIN-/ }).first().click(); await page.getByRole("button", { name: "WhatsApp" }).click();
  await page.getByRole("button", { name: "Send bill and message" }).click(); await expect(page.getByRole("dialog")).toBeHidden();
  const sent = await page.evaluate(() => (window as any).sent); expect(sent.name).toMatch(/^MAIN-\d+\.png$/); expect(sent).toMatchObject({ type: "image/png" }); expect(sent.size).toBeGreaterThan(20000); expect(sent.text).toContain("Total: LKR");
});

test("shortcuts work on every page and can be changed in Settings", async ({ page }) => {
  await signIn(page, "owner"); await page.evaluate(() => localStorage.setItem("vj_branch", "b1")); await page.goto("/sales"); await expect(page.getByRole("heading", { name: "Bills" })).toBeVisible();
  await page.keyboard.press("F1"); await expect(page).toHaveURL(/\/pos$/); await shift(page);
  await page.getByRole("button", { name: /HB Pencil/ }).first().click(); await page.keyboard.press("F3"); await page.keyboard.type("4"); await page.keyboard.press("F4"); await expect(page.getByRole("dialog")).toContainText("Choose customer"); await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toBeHidden();
  await page.keyboard.press("F8"); await expect(page.getByRole("dialog")).toContainText("Bill discount"); await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toBeHidden();
  await page.keyboard.press("F9"); await expect(page.getByRole("dialog")).toContainText("120.00"); await page.keyboard.press("F9"); await expect(page.getByText("Bill saved")).toBeVisible(); await page.keyboard.press("F7"); await expect(page.getByText("Scan or choose a product to start")).toBeVisible();
  await page.goto("/settings"); const pay = page.getByRole("button", { name: /^Pay, then complete/ }); await pay.click(); await page.keyboard.press("b"); await expect(page.getByRole("alert")).toContainText("cannot be used"); await page.keyboard.press("F5"); await expect(pay).toHaveText("F5");
  const lock = page.getByRole("button", { name: /^Lock the screen/ }); await lock.click(); await page.keyboard.press("F9"); await expect(lock).toHaveText("F9");
  await page.goto("/pos"); await page.getByRole("button", { name: /HB Pencil/ }).first().click(); await page.keyboard.press("F5"); await expect(page.getByRole("dialog")).toContainText("Payment"); await page.keyboard.press("F5"); await expect(page.getByText("Bill saved")).toBeVisible();
});

/** Stands in for QZ Tray on the shop's computer and checks each request the way QZ Tray 2.x does. */
async function tray(page: Page) {
  const { createHash, createVerify } = await import("node:crypto"), jobs: any[] = [], bad: string[] = []; let cert = "";
  await page.routeWebSocket(/localhost:\d+/, (ws) => ws.onMessage((raw) => {
    if (raw === "ping") return; const m = JSON.parse(String(raw)), reply = (result: unknown) => ws.send(JSON.stringify({ uid: m.uid, result }));
    if (m.certificate) { cert = m.certificate; return reply(null); } if (m.call === "getVersion") return reply("2.3.0");
    const hash = createHash("sha256").update(JSON.stringify({ call: m.call, params: m.params, timestamp: m.timestamp })).digest("hex");
    if (m.signAlgorithm !== "SHA512" || !createVerify("RSA-SHA512").update(hash).verify(cert, m.signature ?? "", "base64")) bad.push(m.call);
    if (m.call === "printers.find") return reply(["Microsoft Print to PDF", "Xprinter XP-470B", "XP-Q833L", "OneNote (Desktop)"]); if (m.call === "print") jobs.push(m.params); reply(null);
  }));
  return { jobs, bad };
}
test("bills and labels go straight to their own printers", async ({ page }) => {
  const { jobs, bad } = await tray(page); await signIn(page, "manager"); await page.addInitScript(() => { window.print = () => { (window as any).windows = ((window as any).windows ?? 0) + 1; }; });
  await page.goto("/settings"); await page.getByRole("button", { name: "Find printers" }).click(); await expect(page.getByLabel("Bill printer", { exact: true })).toHaveValue("XP-Q833L"); await expect(page.getByLabel("Barcode label printer", { exact: true })).toHaveValue("Xprinter XP-470B"); await expect(page.getByRole("option", { name: /PDF|OneNote/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Test bill" }).click(); await expect.poll(() => jobs.length).toBe(1); await page.getByRole("button", { name: "Test label" }).click(); await expect.poll(() => jobs.length).toBe(2);
  expect(jobs[0]).toMatchObject({ printer: { name: "XP-Q833L" }, options: { units: "mm", size: { width: 72 }, margins: 0 } }); expect(jobs[1]).toMatchObject({ printer: { name: "Xprinter XP-470B" }, options: { size: { width: 30, height: 15 } } });
  await page.goto("/sales"); await page.getByRole("button", { name: /MAIN-/ }).first().click(); await page.getByRole("button", { name: "Reprint" }).click(); await expect.poll(() => jobs.length).toBe(3); expect(jobs[2].printer.name).toBe("XP-Q833L");
  await page.goto("/inventory/labels"); await page.getByLabel("Choose by category").selectOption({ label: "Pens & Pencils" }); await page.getByRole("button", { name: "Add all of these" }).click(); await page.getByLabel("Labels", { exact: true }).first().fill("3");
  const at = page.getByLabel("Barcode label printer", { exact: true }); await expect(at).toHaveValue("Xprinter XP-470B"); await expect(at.getByRole("option")).toHaveCount(3); await page.getByRole("button", { name: /^Print \(/ }).click(); await expect.poll(() => jobs.length).toBe(4); expect(jobs[3].printer.name).toBe("Xprinter XP-470B"); expect(jobs[3].data.length).toBeGreaterThan(5);
  expect(bad).toEqual([]); expect(await page.evaluate(() => (window as any).windows ?? 0)).toBe(0);
  if (process.env.JOBS) (await import("node:fs")).writeFileSync(process.env.JOBS, JSON.stringify(jobs));
});
test("a closed QZ Tray falls back to the print window and names the printer", async ({ page }) => {
  await page.routeWebSocket(/localhost:\d+/, (ws) => ws.close()); await signIn(page, "manager"); await page.addInitScript(() => { localStorage.setItem("vj_printers", JSON.stringify({ bill: "XP-80C", label: "" })); window.print = () => { (window as any).windows = 1; }; });
  await page.goto("/sales"); await page.getByRole("button", { name: /MAIN-/ }).first().click(); await page.getByRole("button", { name: "Reprint" }).click(); await expect(page.getByText(/print window: XP-80C/)).toBeVisible(); await expect.poll(() => page.evaluate(() => (window as any).windows)).toBe(1);
  await page.goto("/settings"); await page.getByRole("button", { name: /Find printers|Look for/ }).click(); await expect(page.getByRole("alert")).toContainText("QZ Tray was not found"); await expect(page.getByRole("link", { name: "override.crt" })).toBeVisible();
});
