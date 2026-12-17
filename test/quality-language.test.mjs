import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const oxlint = join(repo, "node_modules/.bin/oxlint");
const tsc = join(repo, "node_modules/.bin/tsc");
const sourceExtension = /\.[cm]?[jt]sx?$/;
/** @type {import("node:child_process").ExecFileSyncOptionsWithStringEncoding} */
const cli = { cwd: repo, encoding: "utf8" };

await test("all maintained source is linted and belongs to the strict checked-JS/TS project", () => {
  const maintainedFiles = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    cli,
  )
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(repo, path)));
  const inventory = [
    ...new Set(maintainedFiles.filter((path) => sourceExtension.test(path))),
  ].toSorted();
  assert.ok(inventory.length > 0);
  assert.deepEqual(
    maintainedFiles.filter((path) => /(?:^|\/)(?:tsconfig|jsconfig)(?:\.[^/]+)?\.json$/.test(path)),
    ["tsconfig.json"],
    "New compiler projects must be checked by the acceptance command and included here",
  );

  const linted = execFileSync(oxlint, ["--debug=files", "."], cli).trim().split(/\r?\n/);
  assert.deepEqual(linted.map((path) => relative(repo, resolve(repo, path))).toSorted(), inventory);

  const paths = execFileSync(tsc, ["--listFilesOnly", "--pretty", "false"], cli)
    .trim()
    .split(/\r?\n/)
    .map((path) => relative(repo, resolve(repo, path)));
  // Linked host dependencies can resolve outside the repo.
  const maintained = paths.filter(
    (path) =>
      !isAbsolute(path) && !path.startsWith(`..${sep}`) && !path.startsWith(`node_modules${sep}`),
  );
  assert.deepEqual(maintained.toSorted(), inventory);

  /** @type {unknown} */
  const config = JSON.parse(execFileSync(tsc, ["--showConfig"], cli));
  assert.ok(typeof config === "object" && config !== null && "compilerOptions" in config);
  const { compilerOptions } = config;
  assert.ok(typeof compilerOptions === "object" && compilerOptions !== null);
  /** @type {Map<string, unknown>} */
  const options = new Map(Object.entries(compilerOptions));
  for (const key of [
    "allowJs",
    "checkJs",
    "strict",
    "noUnusedLocals",
    "noUnusedParameters",
    "noImplicitReturns",
    "noFallthroughCasesInSwitch",
    "noImplicitOverride",
    "noUncheckedIndexedAccess",
    "exactOptionalPropertyTypes",
    "noUncheckedSideEffectImports",
    "forceConsistentCasingInFileNames",
    "erasableSyntaxOnly",
    "verbatimModuleSyntax",
  ]) {
    assert.equal(options.get(key), true, `Effective ${key} must remain enabled`);
  }
  assert.equal(options.get("noCheck"), false, "The compiler must report diagnostics");
  if (inventory.some((path) => /\.d\.[cm]?ts$/.test(path))) {
    assert.notEqual(options.get("skipLibCheck"), true, "Check maintained declarations in full");
  }
});
