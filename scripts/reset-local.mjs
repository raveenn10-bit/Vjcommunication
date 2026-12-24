// Deletes only this project's local emulator data.
import { rmSync } from "node:fs";
rmSync(new URL("../.wrangler/state", import.meta.url), { recursive: true, force: true });
console.log("Local data cleared");
