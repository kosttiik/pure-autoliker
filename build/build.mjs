import { readFileSync, writeFileSync, rmSync, cpSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(root, "site");
const OUT = join(root, "dist");

const dropBlank = (s) => s.replace(/\n[ \t]*\n+/g, "\n").trim() + "\n";

let css = readFileSync(join(SRC, "styles.css"), "utf8");
css = dropBlank(css.replace(/\/\*[\s\S]*?\*\//g, ""));

let html = readFileSync(join(SRC, "index.html"), "utf8");
html = dropBlank(html.replace(/<!--[\s\S]*?-->/g, ""));

let js = readFileSync(join(SRC, "app.js"), "utf8");
js = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
js = dropBlank(js);

rmSync(OUT, { recursive: true, force: true });
cpSync(SRC, OUT, { recursive: true });
writeFileSync(join(OUT, "styles.css"), css);
writeFileSync(join(OUT, "index.html"), html);
writeFileSync(join(OUT, "app.js"), js);

// The website uses the same HTML, CSS and behavior as the extension.
const DEMO = join(OUT, "demo");
for (const file of ["popup.html", "popup.css", "popup.js", "config.js", "i18n.js", "fonts", "assets", "vendor"]) {
  cpSync(join(root, "src", file), join(DEMO, file), { recursive: true });
}
const popup = readFileSync(join(DEMO, "popup.html"), "utf8");
writeFileSync(join(DEMO, "popup.html"), popup.replace('</head>', '<link rel="stylesheet" href="demo.css"></head>').replace('<script src="config.js">', '<script src="demo.js"></script><script src="config.js">'));
for (const file of ["demo.js", "demo.css"]) cpSync(join(SRC, file), join(DEMO, file));
console.log("built dist/ with shared extension components");
