// Checks that server.json (the MCP Registry entry) agrees with package.json, so a release
// does not publish registry metadata for a different package or version (docs/release.md 4).
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const server = JSON.parse(readFileSync("server.json", "utf8"));
const errors = [];

if (server.name !== pkg.mcpName) {
  errors.push(`server.json name "${server.name}" must equal package.json mcpName "${pkg.mcpName}"`);
}
if (server.version !== pkg.version) {
  errors.push(`server.json version "${server.version}" must equal package.json version "${pkg.version}"`);
}
if (typeof server.description !== "string" || server.description.length > 100) {
  errors.push("server.json description must be a string of at most 100 characters (MCP Registry limit)");
}
const npmPackages = (server.packages ?? []).filter((p) => p.registryType === "npm");
if (npmPackages.length !== 1) {
  errors.push("server.json must list exactly one npm package");
} else {
  const [npm] = npmPackages;
  if (npm.identifier !== pkg.name) {
    errors.push(`server.json npm identifier "${npm.identifier}" must equal package.json name "${pkg.name}"`);
  }
  if (npm.version !== pkg.version) {
    errors.push(`server.json npm version "${npm.version}" must equal package.json version "${pkg.version}"`);
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(e);
  process.exit(1);
}
console.log(`server.json matches package.json (${pkg.mcpName} ${pkg.version})`);
