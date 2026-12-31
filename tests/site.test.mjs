// Checks the page's files fit together: nothing missing, every import exists, clicks reach coins.
import assert from "node:assert";
import { existsSync, readFileSync, readdirSync } from "node:fs";
const root = new URL("../", import.meta.url), read = (p) => readFileSync(new URL(p, root), "utf8");

const html = read("index.html");
for (const [, file] of html.matchAll(/(?:src|href)="((?!https?:|#|data:|mailto:)[^"]+)"/g)) assert(existsSync(new URL(file, root)), `index.html needs ${file}`);

for (const f of readdirSync(new URL("js/", root)).filter((f) => f.endsWith(".js"))) {
  for (const [, names, from] of read(`js/${f}`).matchAll(/import\s*\{([^}]+)\}\s*from\s*"\.\/([^"]+)"/g)) {
    assert(existsSync(new URL(`js/${from}`, root)), `js/${f} imports missing ${from}`);
    // the deploy only adds version stamps to names like this (see pages.yml)
    assert.match(from, /^[a-z]+\.js$/, `js/${from}: use lowercase letters only`);
    const source = read(`js/${from}`);
    for (const name of names.split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean))
      assert(new RegExp(`export\\s+(async\\s+)?(function\\*?|const|let|class)\\s+${name}\\b`).test(source) || new RegExp(`export\\s*\\{[^}]*\\b${name}\\b`).test(source), `js/${f}: ${from} has no export "${name}"`);
  }
}

// <body> carries data-mode too, so matching any [data-mode] would swallow every click on a coin
assert(!/closest\(["'`]\[data-mode\]/.test(read("js/app.js")), 'use closest("button[data-mode]")');
console.log("site: ok");
