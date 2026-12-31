import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import { listMaintainedFiles, sourceExtension } from "../scripts/maintained-files.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const oxlint = join(repo, "node_modules/.bin/oxlint");
const tsc = join(repo, "node_modules/.bin/tsc");
/** @type {import("node:child_process").ExecFileSyncOptionsWithStringEncoding} */
const cli = { cwd: repo, encoding: "utf8" };

nodeTest("all maintained source is linted and belongs to the strict checked-JS/TS project", () => {
  const maintainedFiles = listMaintainedFiles(repo);
  const inventory = maintainedFiles.filter((path) => sourceExtension.test(path)).toSorted();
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
  const options = config.compilerOptions;
  assert.ok(typeof options === "object" && options !== null);
  assert.ok("strict" in options && options.strict === true, "Use the strict compiler profile");
  assert.ok(
    "noCheck" in options && options.noCheck === false,
    "The compiler must report diagnostics",
  );
  assert.ok("allowJs" in options && options.allowJs === true, "Include JavaScript in the project");
  assert.ok("checkJs" in options && options.checkJs === true, "Check JavaScript diagnostics");
  if (inventory.some((path) => /\.d\.[cm]?ts$/.test(path))) {
    assert.ok(
      !("skipLibCheck" in options) || options.skipLibCheck !== true,
      "Check maintained declarations in full",
    );
  }
});
