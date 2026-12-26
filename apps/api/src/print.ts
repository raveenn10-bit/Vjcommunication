import { Hono } from "hono";
import { ApiError, type AppEnv } from "./lib";

/**
 * Direct printing. QZ Tray, a small program on the shop's computer, prints for this site only when each request is signed.
 * The private key stays in the Worker's secrets; the certificate is public and is also what the shop puts beside QZ Tray to trust this system.
 */
const der = (pem: string) => Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
export const print = new Hono<AppEnv>()
  .get("/print/certificate", (c) => {
    if (!c.env.QZ_CERT) throw new ApiError(503, "NO_PRINT_KEY", "Direct printing is not set up yet");
    return c.body(c.env.QZ_CERT, 200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="override.crt"' });
  })
  .post("/print/sign", async (c) => {
    const { hash } = (await c.req.json().catch(() => ({}))) as { hash?: unknown };
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new ApiError(422, "VALIDATION", "Check the highlighted fields");
    if (!c.env.QZ_KEY) throw new ApiError(503, "NO_PRINT_KEY", "Direct printing is not set up yet");
    const key = await crypto.subtle.importKey("pkcs8", der(c.env.QZ_KEY), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-512" }, false, ["sign"]);
    return c.json({ data: { signature: btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(hash))))) } });
  });
