import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { admin } from "./admin";
import { auth, publicAuth, requireUser } from "./auth";
import { catalog } from "./catalog";
import { ApiError, dbError, pickDatabase, uid, type AppEnv, type Bindings } from "./lib";
import { money } from "./money";
import { print } from "./print";
import { reports } from "./reports";
import { sales } from "./sales";

export const app = new Hono<AppEnv>().basePath("/api/v1");

app.use("*", async (c, next) => {
  c.set("requestId", c.req.header("cf-ray") ?? uid());
  await next();
  c.header("Cache-Control", "no-store"); c.header("X-Request-Id", c.var.requestId); c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY"); c.header("Referrer-Policy", "no-referrer"); c.header("X-Robots-Tag", "noindex, nofollow"); c.header("Cross-Origin-Resource-Policy", "same-origin"); c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  if (c.env.ENVIRONMENT !== "local") c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
});
app.use("*", bodyLimit({ maxSize: 2_000_000, onError: () => { throw new ApiError(422, "BODY_TOO_LARGE", "The request is too large"); } }));
// CSRF: a changing request needs an allowed Origin and a header that a cross-site form cannot send.
app.use("*", async (c, next) => {
  if (!["GET", "HEAD"].includes(c.req.method)) {
    const origin = c.req.header("Origin") ?? "";
    if (!c.env.ALLOWED_ORIGINS.split(",").includes(origin) || c.req.header("X-VJ-Client") !== "1") throw new ApiError(403, "BAD_ORIGIN", "This request was blocked");
    // Another tab may have switched demo mode since this page loaded. Without this check a real bill could be saved as a demo bill.
    if ((c.req.header("X-VJ-Mode") === "demo") !== !!c.env.DEMO_MODE && !/\/auth\/(login|setup|pin-login)$/.test(c.req.path)) throw new ApiError(409, "MODE_CHANGED", "Demo mode was switched in another window. The page reloads now");
  }
  await next();
});
app.get("/health", async (c) => { await c.env.DB.prepare("SELECT 1").first(); return c.json({ data: { ok: true } }); });
app.route("/", publicAuth);
app.use("*", requireUser);
for (const r of [auth, catalog, sales, money, reports, admin, print]) app.route("/", r);
app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: c.var.requestId } }, 404));
app.onError((err, c) => {
  const e = err instanceof ApiError ? err : /D1_|SQLITE/.test(String(err)) ? dbError(err) : new ApiError(500, "INTERNAL", "Something went wrong");
  if (!(err instanceof ApiError)) console.error(c.var.requestId, err.message);
  return c.json({ error: { code: e.code, message: e.message, requestId: c.var.requestId, ...e.extra } }, e.status as 400);
});
export default { fetch: (req: Request, env: Bindings, ctx: ExecutionContext) => app.fetch(req, pickDatabase(req, env), ctx) };
