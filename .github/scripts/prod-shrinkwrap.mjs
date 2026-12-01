// Remove dev-only entries from npm-shrinkwrap.json before publishing (design §11.1).
//
// npm installs every package listed in a dependency's shrinkwrap, devDependencies
// included: 0.1.0-rc.1 pulled Biome, Vitest and TypeScript (with binaries for every
// platform, 1.4 GB) onto users' machines. Keeping only the runtime tree still pins
// every transitive dependency, which is why the shrinkwrap is there.
//
// Usage (in the package root, after `npm shrinkwrap`): node .github/scripts/prod-shrinkwrap.mjs

import { readFileSync, writeFileSync } from "node:fs";

const file = "npm-shrinkwrap.json";
const shrinkwrap = JSON.parse(readFileSync(file, "utf8"));
const packages = shrinkwrap.packages ?? {};
if (!packages[""]) throw new Error(`${file} has no root entry (lockfileVersion 2 or later expected).`);

let removed = 0;
for (const [path, entry] of Object.entries(packages)) {
  // "dev": only needed by devDependencies. "devOptional": only needed by devDependencies
  // or as an optional dependency of them.
  if (path !== "" && (entry.dev === true || entry.devOptional === true)) {
    delete packages[path];
    removed++;
  }
}
delete packages[""].devDependencies;

const left = Object.keys(packages).filter((p) => p !== "");
const devNames = ["typescript", "vitest", "@biomejs/biome", "@types/node"];
const stillThere = left.filter((p) => devNames.some((n) => p === `node_modules/${n}`));
if (stillThere.length > 0) throw new Error(`dev packages left in ${file}: ${stillThere.join(", ")}`);

writeFileSync(file, `${JSON.stringify(shrinkwrap, null, 2)}\n`);
console.log(`${file}: removed ${removed} dev-only entries, ${left.length} runtime entries remain.`);
