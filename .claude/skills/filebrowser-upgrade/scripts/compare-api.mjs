#!/usr/bin/env node
// Compares two FileBrowser Quantum Swagger files, focusing on the operations this MCP server calls.
// The operations are read from src/client/api.ts, so the list never drifts from the code.
//
// Run it from the repository root in a throwaway Node.js container (the host needs only Docker):
//
//   docker run --rm --network none --read-only -v "$PWD":/work:ro -w /work node:24-bookworm-slim \
//     node .claude/skills/filebrowser-upgrade/scripts/compare-api.mjs \
//     docs/api/swagger-v2.1.0-stable.json docs/api/swagger-v2.2.0-stable.json
//
// Exit code: 0 = no difference in the operations used, 1 = some used operation changed,
// 2 = some used operation is missing from the new file, 64 = bad arguments.
// Swagger only describes the declared API. Behavior changes (status codes, quirks marked
// 【実機】 in docs/design.md) are not visible here; see ../references/quirks.md.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// This file is .claude/skills/filebrowser-upgrade/scripts/compare-api.mjs.
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

const [oldFile, newFile] = process.argv.slice(2);
if (!oldFile || !newFile) {
  console.error(
    "usage: node .claude/skills/filebrowser-upgrade/scripts/compare-api.mjs <old-swagger.json> <new-swagger.json>",
  );
  process.exit(64);
}
const oldSpec = JSON.parse(readFileSync(oldFile, "utf8"));
const newSpec = JSON.parse(readFileSync(newFile, "utf8"));

/** Operations the MCP server calls: `method: "GET", path: "/api/..."` pairs in api.ts. */
function usedOperations() {
  const source = readFileSync(join(root, "src", "client", "api.ts"), "utf8");
  const re = /method:\s*"(GET|POST|PUT|PATCH|DELETE)",\s*path:\s*"(\/api\/[^"]+)"/g;
  const ops = new Map();
  for (const m of source.matchAll(re)) ops.set(`${m[1]} ${m[2]}`, { method: m[1], path: m[2] });
  return [...ops.values()];
}

/** Swagger paths have no "/api" prefix (basePath is "/api"). */
function specPath(spec, path) {
  const base = spec.basePath && spec.basePath !== "/" ? spec.basePath : "";
  return base && path.startsWith(base) ? path.slice(base.length) || "/" : path;
}

function getOperation(spec, op) {
  return spec.paths?.[specPath(spec, op.path)]?.[op.method.toLowerCase()];
}

const stable = (v) => JSON.stringify(v, Object.keys(flatKeys(v)).sort());
function flatKeys(v, acc = {}) {
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      acc[k] = true;
      flatKeys(x, acc);
    }
  }
  return acc;
}

/** Every definition name reachable from a value through $ref. */
function refsOf(spec, value, seen = new Set()) {
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (typeof v.$ref === "string") {
      const name = v.$ref.replace("#/definitions/", "");
      if (!seen.has(name)) {
        seen.add(name);
        walk(spec.definitions?.[name]);
      }
    }
    for (const x of Object.values(v)) walk(x);
  };
  walk(value);
  return seen;
}

function diffKeyed(label, before = [], after = [], keyOf) {
  const lines = [];
  const a = new Map(before.map((x) => [keyOf(x), x]));
  const b = new Map(after.map((x) => [keyOf(x), x]));
  for (const [k, x] of b) {
    if (!a.has(k)) lines.push(`    + ${label} ${k}`);
    else if (stable(a.get(k)) !== stable(x)) lines.push(`    ~ ${label} ${k}`);
  }
  for (const k of a.keys()) if (!b.has(k)) lines.push(`    - ${label} ${k}`);
  return lines;
}

function diffDefinition(name) {
  const a = oldSpec.definitions?.[name];
  const b = newSpec.definitions?.[name];
  if (!a) return [`    + definition ${name}`];
  if (!b) return [`    - definition ${name}`];
  if (stable(a) === stable(b)) return [];
  const pa = a.properties ?? {};
  const pb = b.properties ?? {};
  const lines = [];
  for (const p of Object.keys(pb)) {
    if (!(p in pa)) lines.push(`    + ${name}.${p}`);
    else if (stable(pa[p]) !== stable(pb[p])) lines.push(`    ~ ${name}.${p}`);
  }
  for (const p of Object.keys(pa)) if (!(p in pb)) lines.push(`    - ${name}.${p}`);
  return lines.length > 0 ? lines : [`    ~ definition ${name} (outside properties)`];
}

let exitCode = 0;
console.log("== Operations used by src/client/api.ts ==");
for (const op of usedOperations()) {
  const label = `${op.method} ${op.path}`;
  const a = getOperation(oldSpec, op);
  const b = getOperation(newSpec, op);
  if (!b) {
    console.log(`MISSING  ${label}${a ? "" : " (also missing from the old file)"}`);
    exitCode = 2;
    continue;
  }
  if (!a) {
    console.log(`NEW      ${label} (not in the old file)`);
    continue;
  }
  const lines = [
    ...diffKeyed("param", a.parameters, b.parameters, (p) => `${p.in}:${p.name}`),
    ...diffKeyed(
      "response",
      Object.entries(a.responses ?? {}).map(([code, r]) => ({ code, ...r })),
      Object.entries(b.responses ?? {}).map(([code, r]) => ({ code, ...r })),
      (r) => r.code,
    ),
  ];
  for (const name of new Set([...refsOf(oldSpec, a), ...refsOf(newSpec, b)])) {
    lines.push(...diffDefinition(name));
  }
  if (b.deprecated && !a.deprecated) lines.unshift("    ! deprecated in the new file: look for its replacement");
  if (lines.length === 0 && stable(a) !== stable(b)) lines.push("    ~ description or other fields");
  console.log(`${lines.length > 0 ? "CHANGED " : "same    "} ${label}`);
  for (const l of lines) console.log(l);
  if (lines.length > 0 && exitCode === 0) exitCode = 1;
}

// New and removed operations anywhere in the API. New ones are candidates for new features,
// never part of a compatibility fix: SKILL.md P2 says how to classify them.
const operations = (spec) =>
  new Map(
    Object.entries(spec.paths ?? {}).flatMap(([path, ops]) =>
      Object.entries(ops)
        .filter(([method]) => ["get", "post", "put", "patch", "delete"].includes(method))
        .map(([method, op]) => [`${method.toUpperCase()} ${path}`, op]),
    ),
  );
const before = operations(oldSpec);
const after = operations(newSpec);
console.log("\n== New operations (not used by this server) ==");
for (const [key, op] of [...after].filter(([k]) => !before.has(k)).sort()) {
  const params = (op.parameters ?? []).map((p) => p.name).join(", ");
  console.log(`+ ${key}  ${op.summary ?? ""}${params ? `  (params: ${params})` : ""}`);
}
const used = new Set(usedOperations().map((op) => `${op.method} ${specPath(oldSpec, op.path)}`));
console.log("\n== Changed operations (not used by this server) ==");
for (const [key, op] of [...after].filter(([k]) => before.has(k) && !used.has(k)).sort()) {
  if (stable(before.get(key)) !== stable(op)) console.log(`~ ${key}  ${op.summary ?? ""}`);
}
console.log("\n== Removed operations ==");
for (const key of [...before.keys()].filter((k) => !after.has(k)).sort()) console.log(`- ${key}`);
process.exit(exitCode);
