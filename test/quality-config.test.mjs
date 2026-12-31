import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import { checkSource } from "../scripts/check-lint-directives.mjs";

const checker = fileURLToPath(new URL("../scripts/check-lint-directives.mjs", import.meta.url));
const lintReason = /Lint directives must use a standalone/;
const typeReason = /Compiler suppressions require a described @ts-expect-error/;
const lintDescription = "The host's debugger is required to pause the inspection fixture.";
const lintDirective = `oxlint-disable-next-line no-debugger -- ${lintDescription}`;
const typeDirective = "@ts-expect-error: A nonstring value must be rejected.";
const code = "const value = 1;\n";

/** @param {import("node:test").TestContext} t */
async function createFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "zai-directive-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "src"));
  return root;
}

/** @param {string} root @param {string[]} paths */
function runChecker(root, ...paths) {
  const result = spawnSync(process.execPath, [checker, ...paths], { cwd: root, encoding: "utf8" });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.stdout, "");
  return result;
}

nodeTest("directive policy inspects comments, not literals or prose", () => {
  assert.deepEqual(
    checkSource(
      "src/probe.ts",
      `export const literal = "// oxlint-disable";
export const template = \`/* eslint no-debugger: 'off' */\`;
export const pattern = /oxlint-disable/;
/** Example: oxlint-disable-next-line no-debugger is forbidden. */
/* oxlint checks all files in this directory */
/* eslint is not used in this repository */
// Prose mentioning @ts-nocheck is not a directive.
// @ts-check
`,
    ),
    [],
  );
});

nodeTest("directive policy accepts one documented Oxlint rule per standalone line", () => {
  assert.deepEqual(
    checkSource(
      "src/probe.ts",
      `  //\t${lintDirective}\r\n  debugger;\r\n// oxlint-disable-next-line typescript/no-unsafe-call -- The host resolves this callback by registered name.\ncallback();`,
    ),
    [],
  );
});

nodeTest("directive policy rejects disables of the compiler-comment rule", () => {
  for (const rule of ["ban-ts-comment", "typescript/ban-ts-comment"]) {
    const source = `// oxlint-disable-next-line ${rule} -- ${lintDescription}`;
    assertViolation("src/probe.ts", source, /Compiler-comment checks cannot be disabled/, 1);
  }
});

nodeTest("directive policy accepts described expectations in dedicated TypeScript tests", () => {
  for (const suffix of ["test-d", "spec-d"]) {
    for (const extension of ["ts", "tsx", "mts", "cts"]) {
      const path = `test/contracts.${suffix}.${extension}`;
      assert.deepEqual(
        checkSource(path, `// ${typeDirective}\nconst value: string = 1;`),
        [],
        path,
      );
    }
  }
  assert.deepEqual(
    checkSource("test/contracts.test-d.ts", `/* ${typeDirective} */\nconst value: string = 1;`),
    [],
  );
});

nodeTest(
  "directive policy rejects blanket, range, same-line, undocumented, and ESLint directives",
  () => {
    /** @type {readonly (readonly [source: string, line?: number])[]} */
    const cases = [
      ["// oxlint-disable"],
      ["/* oxlint-disable no-debugger */"],
      ["// oxlint-enable no-debugger"],
      ["debugger; // oxlint-disable-line no-debugger"],
      ["// oxlint-disable-next-line"],
      [`const emoji = "🦊"; // ${lintDirective}`],
      [`/// ${lintDirective}`],
      [`/* ${lintDirective} */`],
      [`/* ${lintDirective}\n */`],
      [
        `/*\r\n * oxlint-disable-next-line no-debugger\r\n * no-console -- ${lintDescription}\r\n */`,
        2,
      ],
      [`// oxlint-disable-next-line no-debugger no-console -- ${lintDescription}`],
      [`// oxlint-disable-next-line no-debugger, no-console -- ${lintDescription}`],
      ["// oxlint-disable-next-line no-debugger -- false positive."],
      ["// oxlint-disable-next-line no-debugger -- intentionally  disabled."],
      ["// oxlint-disable-next-line no-debugger -- ????????????"],
      ["// oxlint-disable-next-line no-debugger -- "],
      [`// ${lintDescription}\n// oxlint-disable-next-line no-debugger`, 2],
      ["// eslint-disable"],
      ["// eslint-enable no-debugger"],
      ["debugger; // eslint-disable-line no-debugger"],
      [`// eslint-disable-next-line no-debugger -- ${lintDescription}`],
      ["/* eslint-env browser */"],
      ["/* oxlint-env browser */"],
      ['/*\n * eslint no-debugger: "off"\n */', 2],
      ['/* oxlint no-debugger: "off" */'],
      ["/* eslint global foo */"],
      ["/* oxlint globals bar */"],
    ];
    for (const [source, line = 1] of cases) {
      assertViolation("src/probe.ts", source, lintReason, line);
    }
  },
);

nodeTest(
  "directive policy rejects disguised compiler escapes and out-of-scope expectations",
  () => {
    /** @type {readonly (readonly [file: string, source: string, line?: number])[]} */
    const cases = [
      ["src/probe.ts", "/**\n * @ts-ignore: Compiler escapes remain forbidden.\n */", 2],
      ["src/probe.ts", "// @ts-ignoreSuffix"],
      ["src/probe.ts", "// @ts-nocheck_suffix"],
      ["src/probe.ts", `${code}// @ts-nocheck`, 2],
      ["src/probe.ts", "// @TS-NOCHECK"],
      ["src/probe.ts", "//\t\uFEFF@ts-ignore"],
      ["src/probe.ts", "/*\t\uFEFF@ts-ignore */"],
      ["src/probe.mjs", "/// @ts-nocheck"],
      ["src/probe.mjs", "/// @ts-ignore"],
      ["src/probe.cjs", "///\t@TS-NOCHECK"],
      ["src/probe.js", "/* comment\u2028\t*\uFEFF@ts-expect-error */", 2],
      ["src/probe.mjs", "/* comment\r ** @ts-ignore */", 2],
      ["src/probe.ts", `// ${typeDirective}`],
      ["test/probe.test.ts", `// ${typeDirective}`],
      ...["js", "jsx", "mjs", "cjs"].map(
        (extension) =>
          /** @type {const} */ ([`test/contracts.test-d.${extension}`, `// ${typeDirective}`]),
      ),
      [
        "test/contracts.test-d.ts",
        "// @ts-expect-errorSuffix: A nonstring value must be rejected.",
      ],
      ["test/contracts.test-d.ts", "// @TS-EXPECT-ERROR: A nonstring value must be rejected."],
      ["test/contracts.test-d.ts", `/// ${typeDirective}`],
      ["test/contracts.test-d.ts", `/*\n * ${typeDirective}\n */`, 2],
      ["test/contracts.test-d.ts", "// @ts-expect-error"],
      ["test/contracts.test-d.ts", "// @ts-expect-error: short"],
      ["test/contracts.test-d.ts", "// @ts-expect-error: ????????????"],
      ["test/contracts.test-d.ts", "// @ts-expect-error: false positive."],
    ];
    for (const [file, source, line = 1] of cases) {
      assertViolation(file, source, typeReason, line);
    }
  },
);

/** @param {string} file @param {string} source @param {RegExp} reason @param {number} line */
function assertViolation(file, source, reason, line) {
  const findings = checkSource(file, `${source}\n${code}`);
  assert.equal(findings.length, 1, `${file}: ${source}`);
  const [finding] = findings;
  const prefix = `${file}:${line}: `;
  assert.ok(finding !== undefined && finding.startsWith(prefix), finding);
  assert.match(finding.slice(prefix.length), reason);
}

nodeTest("directive policy fails closed on invalid source", () => {
  assert.throws(
    () => checkSource("src/probe.ts", "const = ;\n"),
    /^Error: src\/probe\.ts: Cannot inspect directives in invalid source:/,
  );
});

nodeTest("directive policy CLI returns 0 for clean source and 1 for violations", async (t) => {
  const root = await createFixture(t);
  const path = "src/probe.ts";
  await writeFile(join(root, path), `// ${lintDirective}\ndebugger;\n`);
  const clean = runChecker(root, path);
  assert.equal(clean.status, 0);
  assert.equal(clean.stderr, "");

  await writeFile(join(root, path), `// oxlint-disable\n${code}`);
  const rejected = runChecker(root, "src");
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /^src[\\/]probe\.ts:1: /);
  assert.match(rejected.stderr, lintReason);
});

nodeTest(
  "directive policy CLI supports POSIX -- end-of-options for dash-prefixed paths",
  async (t) => {
    const root = await createFixture(t);
    const dashPath = "-probe.ts";
    await writeFile(join(root, dashPath), code);

    const withoutSeparator = runChecker(root, dashPath);
    assert.equal(withoutSeparator.status, 1);
    assert.match(withoutSeparator.stderr, /Unknown option/);

    const clean = runChecker(root, "--", dashPath);
    assert.equal(clean.status, 0);
    assert.equal(clean.stderr, "");

    await writeFile(join(root, dashPath), `// oxlint-disable\n${code}`);
    const rejected = runChecker(root, "--", dashPath);
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /^-probe\.ts:1: /);
    assert.match(rejected.stderr, lintReason);
  },
);

nodeTest("directive policy defaults to tracked and unignored untracked Git source", async (t) => {
  const root = await createFixture(t);
  execFileSync("git", ["init", "--quiet", "--template="], { cwd: root });
  await writeFile(join(root, ".gitignore"), "*.ignored.ts\n");
  const tracked = "src/tracked file.ignored.ts";
  const deletedTracked = "src/deleted.ts";
  await writeFile(join(root, tracked), code);
  await writeFile(join(root, deletedTracked), code);
  execFileSync("git", ["add", "--force", "--", tracked, deletedTracked], { cwd: root });
  await unlink(join(root, deletedTracked));
  await writeFile(join(root, "src/untracked.ignored.ts"), "const = ;\n");
  const clean = runChecker(root);
  assert.equal(clean.status, 0);
  assert.equal(clean.stderr, "");

  await writeFile(join(root, tracked), `// eslint-disable\n${code}`);
  await writeFile(join(root, "src/new file.mjs"), `// @ts-ignore\n${code}`);
  const rejected = runChecker(root);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /^src\/tracked file\.ignored\.ts:1: /m);
  assert.match(rejected.stderr, /^src\/new file\.mjs:1: /m);
  assert.doesNotMatch(rejected.stderr, /src\/untracked\.ignored\.ts/);
  assert.doesNotMatch(rejected.stderr, /src\/deleted\.ts/);
});
