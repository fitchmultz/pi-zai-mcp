import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import {
  parsePackJsonOutput,
  validatePackedFiles,
  validateShippedImports,
} from "../scripts/check-packed-consumer.mjs";

const rootFiles = ["package.json", "README.md", "LICENSE", "CHANGELOG.md"];
const entrypoints = ["extensions/zai-mcp-search.ts", "extensions/zai-mcp-status.ts"];
const packedFiles = [...rootFiles, ...entrypoints, "src/index.ts"];

nodeTest("the public package allows unrestricted cross-platform installation", () => {
  /** @type {unknown} */
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(typeof manifest === "object" && manifest !== null);
  assert.ok(
    !("os" in manifest),
    "npm must allow installation on all platforms, including Termux and Windows",
  );
});

nodeTest("packed tarballs enforce required files, entrypoints, and strict allowlist", () => {
  assert.deepEqual(
    validatePackedFiles(
      packedFiles,
      entrypoints.map((name) => `./${name}`),
    ),
    [],
  );

  /** @param {readonly string[]} files @param {string} expected */
  const expectError = (files, expected) =>
    assert.deepEqual(validatePackedFiles(files, entrypoints), [expected]);

  for (const file of rootFiles) {
    expectError(
      packedFiles.filter((name) => name !== file),
      `Packed tarball is missing required file "${file}".`,
    );
  }
  for (const file of entrypoints) {
    expectError(
      packedFiles.filter((name) => name !== file),
      `Packed tarball is missing declared pi.extensions entry "${file}".`,
    );
  }
  for (const file of ["src/index.d.ts", "src/types.d.mts", "src/types.d.cts"]) {
    expectError(
      [...packedFiles, file],
      `Packed tarball must not contain handwritten declaration file "${file}".`,
    );
  }
  for (const file of [
    "AGENTS.md",
    ".NPMRC",
    "src/.env.local",
    "node_modules/yaml/index.js",
    "src/node_modules/leak.js",
    "docs/development.md",
    "test/quality-pack.test.mjs",
  ]) {
    expectError([...packedFiles, file], `Packed tarball contains disallowed path "${file}".`);
  }
});

nodeTest("shipped-import audit allows runtime deps, peers, builtins, and relative paths", () => {
  const allowed = new Set([
    "@modelcontextprotocol/client",
    "@z_ai/mcp-server",
    "@earendil-works/pi-coding-agent",
    "@earendil-works/pi-tui",
    "typebox",
  ]);
  const validSource = `
import { createRequire } from "node:module";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { helper } from "./tools.ts";
export { register } from "../src/index.ts";
const req = createRequire(import.meta.url);
req("../package.json");
req.resolve("@z_ai/mcp-server/package.json");
await import("@modelcontextprotocol/client");
await import("@modelcontextprotocol/client/stdio");
`;
  assert.deepEqual(validateShippedImports("src/ok.ts", validSource, allowed), []);
});

nodeTest("shipped-import audit rejects devDependencies and non-static specifiers", () => {
  const allowed = new Set(["@modelcontextprotocol/client", "typebox"]);
  const badSource = `
import { parse } from "yaml";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
export { parseSync } from "oxc-parser";
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
req("tsrs");
createRequire(import.meta.url).resolve("oxlint");
await import("oxfmt");
`;
  const devFindings = validateShippedImports("src/bad.ts", badSource, allowed);
  assert.equal(devFindings.length, 6);
  const devText = devFindings.join("\n");
  for (const spec of [
    "yaml",
    "@modelcontextprotocol/sdk/server/index.js",
    "oxc-parser",
    "tsrs",
    "oxlint",
    "oxfmt",
  ]) {
    assert.ok(devText.includes(`"${spec}"`), spec);
  }

  const dynamicSource = `
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
export async function load(name: string) {
  await import(name);
  req(name);
  req.resolve(\`\${name}/package.json\`);
  require(name);
  require.resolve(name);
}
`;
  const dynamicFindings = validateShippedImports("src/dynamic.ts", dynamicSource, allowed);
  assert.equal(dynamicFindings.length, 5);
  for (const [pattern, count] of /** @type {const} */ ([
    [/non-static dynamic import\(\)/, 1],
    [/non-static require\(\)/, 2],
    [/non-static require\.resolve\(\)/, 2],
  ])) {
    assert.equal(dynamicFindings.filter((line) => pattern.test(line)).length, count);
  }
});

nodeTest("shipped-import audit catches @z_ai/mcp-server in the real src/servers.ts source", () => {
  const serversSource = readFileSync(
    fileURLToPath(new URL("../src/servers.ts", import.meta.url)),
    "utf8",
  );
  assert.deepEqual(
    validateShippedImports(
      "src/servers.ts",
      serversSource,
      new Set(["@modelcontextprotocol/client", "@z_ai/mcp-server"]),
    ),
    [],
  );

  const findings = validateShippedImports(
    "src/servers.ts",
    serversSource,
    new Set(["@modelcontextprotocol/client"]),
  );
  assert.equal(findings.length, 1);
  assert.match(findings[0] ?? "", /"@z_ai\/mcp-server\/package\.json".*"@z_ai\/mcp-server"/);
});

nodeTest("npm pack metadata parses valid output and rejects malformed entries", () => {
  const filename = "pi-zai-mcp-1.0.0.tgz";
  const pack = { filename, files: packedFiles.map((path) => ({ path, size: 1 })) };
  const expected = { filename, files: packedFiles };
  assert.deepEqual(parsePackJsonOutput([pack]), expected);
  assert.deepEqual(parsePackJsonOutput({ "pi-zai-mcp@1.0.0": pack }), expected);

  const minimalPack = { filename, files: [{ path: "package.json" }] };
  for (const [output, diagnostic] of /** @type {const} */ ([
    [null, /expected an array or object/],
    [[], /exactly 1 packed tarball/],
    [[minimalPack, minimalPack], /exactly 1 packed tarball/],
    [[null], /expected an object/],
    [[{ ...minimalPack, filename: " " }], /valid tarball filename/],
    [[{ ...minimalPack, files: {} }], /missing the files array/],
    [[{ ...minimalPack, files: [{ path: 123 }] }], /missing a string path/],
  ])) {
    assert.throws(() => parsePackJsonOutput(output), diagnostic);
  }
});
