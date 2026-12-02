// Builds dist/demo: the static, server-less build of the web app (LocalApi adapter) used for the hosted demo.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist/demo");
mkdirSync(out, { recursive: true });
// The artifact host supplies the document skeleton, so keep only what goes inside <head> and <body>.
let html = readFileSync(join(root, "web/index.html"), "utf8");
html = html.replace(/<!doctype html>\s*/i, "").replace(/<\/?html[^>]*>\s*/gi, "").replace(/<\/?head>\s*/gi, "").replace(/<\/?body>\s*/gi, "")
  .replace(/<meta charset="utf-8">\s*/i, "").replace(/<meta name="viewport"[^>]*>\s*/i, "");
// The static build never has a server, so skip the probe for one.
html = html.replace('<script src="api.js"></script>', '<script>window.PASSDOWN_STATIC = true;</script>\n<script src="api.js"></script>');
// Hosts may serve these files without a charset, so make them pure ASCII: escapes in JS, entities in HTML/CSS.
const jsAscii = (t) => t.replace(/[^\x00-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
const htmlAscii = (t) => t.replace(/[^\x00-\x7f]/g, (c) => "&#x" + c.codePointAt(0).toString(16) + ";");
writeFileSync(join(out, "index.html"), htmlAscii(html));
for (const [dir, f] of [["web", "app.js"], ["web", "api.js"], ["shared", "core.js"], ["shared", "domain.js"]]) writeFileSync(join(out, f), jsAscii(readFileSync(join(root, dir, f), "utf8")));
writeFileSync(join(out, "styles.css"), readFileSync(join(root, "web/styles.css"), "utf8").replace(/[^\x00-\x7f]/g, (c) => "\\" + c.charCodeAt(0).toString(16) + " "));
copyFileSync(join(root, "data/seed-recalls.json"), join(out, "recalls.json"));
console.log("demo build written to dist/demo");
