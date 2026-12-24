// Lists every English text that can reach t(): t("..."), known label props, and server messages.
import { readdirSync, readFileSync } from "node:fs";
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) && e.name !== "si.ts" ? [`${d}/${e.name}`] : []));
export function keys(root = new URL("..", import.meta.url).pathname) {
  const out = new Set(), add = (s) => /[A-Za-z]{2}/.test(s) && out.add(s.replace(/\\"/g, '"'));
  for (const f of files(`${root}apps/web/src`)) { const s = readFileSync(f, "utf8");
    for (const m of s.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)+)"/g)) add(m[1]);
    for (const m of s.matchAll(/\bt\([^()"]*\? "([^"]+)" : (?:[^()"]*\? "([^"]+)" : )?"([^"]+)"\)/g)) m.slice(1).forEach((x) => x && add(x));
    for (const m of s.matchAll(/\b(?:hint|error)=(?:"([^"]+)"|\{([^}]+)\})/g)) { if (m[1]) add(m[1]); else for (const x of m[2].matchAll(/\? "([^"]+)"|: "([^"]+)"/g)) add(x[1] ?? x[2]); }
    for (const m of s.matchAll(/new Error\("([^"]+)"\)/g)) add(m[1]);
    for (const m of s.matchAll(/(?:METHOD|MOVE|MOVES|KIND|NAMES): Record<[^>]+> = \{([^}]+)\}/g)) for (const x of m[1].matchAll(/: "([^"]+)"/g)) add(x[1]);
    for (const m of s.matchAll(/label: "([^"]+)"/g)) add(m[1]); for (const m of s.matchAll(/\["(Overview|Sales|Inventory|Business|Analytics|System)", \[/g)) add(m[1]);
    for (const m of s.matchAll(/const bad = (.+);/g)) for (const x of m[1].matchAll(/\? "([^"]+)"/g)) add(x[1]);
    for (const m of s.matchAll(/\["(show\w+)", "([^"]+)"\]/g)) add(m[2]); for (const m of s.matchAll(/\["([a-z]+)", "([A-Z][^"]+)"\]/g)) add(m[2]); for (const m of s.matchAll(/\["([A-Z0-9][^"]+)", (?:d\.|")/g)) add(m[1]);
    for (const m of s.matchAll(/\{\["(Rent[^\]]+)\]/g)) m[1].split('", "').forEach((x) => add(x.replace(/"$/, "")));
    for (const m of s.matchAll(/tab\("\w+", "(\w+)"\)/g)) add(m[1]);
  }
  for (const f of files(`${root}apps/api/src`)) { const s = readFileSync(f, "utf8");
    for (const m of s.matchAll(/new ApiError\(\d+, "\w+", "([^"]+)"/g)) add(m[1]); for (const m of s.matchAll(/^\s*\w+: \[\d+, "([^"]+)"|\], ?\w+: \[\d+, "([^"]+)"/gm)) add(m[1] ?? m[2]);
    for (const m of s.matchAll(/fieldErrors: \{ \w+: "([^"]+)"/g)) add(m[1]); for (const m of s.matchAll(/\b[TMN]\("\w+", "([^"]+)"\)/g)) add(m[1]); for (const m of s.matchAll(/NOTE_\w+ = "([^"]+)"/g)) add(m[1]); for (const m of s.matchAll(/, \[((?:NOTE_\w+, )?"[^\]]+)\]\)/g)) for (const x of m[1].matchAll(/"([^"]+)"/g)) add(x[1]); for (const m of s.matchAll(/e\.push\("([^"]+)"\)/g)) add(m[1]);
  }
  const c = readFileSync(`${root}packages/domain/src/index.ts`, "utf8").match(/PERMISSIONS = \{([\s\S]*?)\} as const/)[1]; for (const m of c.matchAll(/": "([^"]+)"/g)) add(m[1]);
  for (const m of readFileSync(`${root}packages/contracts/src/index.ts`, "utf8").matchAll(/(?:, |message: )"([A-Z][a-z][^"]+)"/g)) add(m[1]);
  return [...out].sort();
}
if (process.argv[1] === new URL(import.meta.url).pathname) console.log(keys().join("\n"));
