// The package version (design §2.1: initialize reports package.json's version).
// src/ and dist/ both sit directly under the package root, so "../package.json" works for both.

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
export const VERSION: string = (require("../package.json") as { version: string }).version;
