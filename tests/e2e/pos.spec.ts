import { expect, test, type Page } from "@playwright/test";
// Needs fresh demo data: pnpm db:reset && pnpm build
const PW = "demo-password-1";
async function signIn(page: Page, who: string) {
  await page.goto("/"); await page.getByLabel("Username").fill(who); await page.getByLabel("Password").fill(PW); await page.getByRole("button", { name: "Sign in" }).click();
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
  await page.keyboard.type("2000000000006", { delay: 5 }); await page.keyboard.press("Enter");
  const bill = page.getByRole("region", { name: "Bill" }); await expect(bill.getByText("Ballpoint Pen Blue")).toBeVisible();
  await page.keyboard.type("2000000000006", { delay: 5 }); await page.keyboard.press("Enter");
  await expect(bill.getByLabel(/^Quantity/)).toHaveValue("2");
  await page.keyboard.type("9999999999999"); await page.keyboard.press("Enter"); await expect(page.getByRole("alert")).toContainText("No product has this barcode");
  await page.keyboard.press("F9"); await page.getByLabel("Cash received").fill("100");
  await expect(page.getByRole("dialog")).toContainText("30.00"); await page.keyboard.press("Enter");
  await expect(page.getByText("Bill saved")).toBeVisible(); await page.getByRole("button", { name: "Print receipt" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).printed.length)).toBe(1);
  const text = await page.evaluate(() => (window as any).printed[0]); expect(text).toContain("70.00"); expect(text).toContain("MAIN-");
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
const ROUTES = ["/app", "/pos", "/sales", "/cash-sessions", "/inventory/products", "/inventory/stock", "/inventory/categories", "/inventory/purchases", "/inventory/suppliers", "/inventory/import", "/customers", "/customers/cu1", "/credit", "/expenses", "/branches", "/team", "/reports", "/settings", "/settings/receipt", "/settings/audit", "/settings/backups"];
for (const width of [360, 768, 1024, 1440]) test(`every owner page fits ${width}px in English and Sinhala`, async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.setViewportSize({ width, height: 800 }); await signIn(page, "owner"); errors.length = 0;
  for (const lang of ["en", "si"]) { await page.evaluate((l) => { localStorage.setItem("vj_lang", l); localStorage.setItem("vj_branch", "b1"); }, lang);
    for (const r of ROUTES) { await page.goto(r); await page.waitForLoadState("networkidle"); await expect(page.locator("#main h1").first()).toBeAttached();
      const over = await page.evaluate(() => { const m = document.getElementById("main")!; return Math.max(document.documentElement.scrollWidth - innerWidth, m.scrollWidth - m.clientWidth); }); expect(over, `${r} ${lang}`).toBeLessThanOrEqual(0);
      if (process.env.SHOTS && (width === 360 || width === 1440)) await page.screenshot({ path: `${process.env.SHOTS}/${width}-${lang}${r.replaceAll("/", "_")}.png` }); } }
  expect(errors).toEqual([]);
});
