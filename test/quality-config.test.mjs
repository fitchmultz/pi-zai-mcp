import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkSource } from "../scripts/check-lint-directives.mjs";

const checker = fileURLToPath(new URL("../scripts/check-lint-directives.mjs", import.meta.url));
const lintReason = /must name one approved rule and cite a recorded quality exception/;
const typeReason = /Compiler suppressions require a described @ts-expect-error/;
const multilineReason = /Lint directives must use a single-line comment/;
const sdkCallback = "-- QX-001: The MCP Client exposes onclose, not an EventTarget.";
const sdkDirective = `oxlint-disable-next-line unicorn/prefer-add-event-listener ${sdkCallback}`;
const sequencing = "-- QX-TEST: Wait for each journal write before starting the next one.";
const typeTestReason = "@ts-expect-error: A nonstring value must be rejected.";

/** @param {import("node:test").TestContext} t @param {string} file @param {string} source @param {boolean} [full] */
async function checkCli(t, file, source, full = false) {
  const root = await mkdtemp(join(tmpdir(), "zai-directive-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), source);
  const result = spawnSync(process.execPath, full ? [checker] : [checker, file], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.stdout, "");
  return result;
}

await test("directive policy inspects comments, not literals or prose", () => {
  const { findings } = checkSource(
    "src/probe.ts",
    `export const literal = "// oxlint-disable";
export const template = \`// @ts-ignore\`;
export const pattern = /oxlint-disable/;
/** Example: oxlint-disable-next-line no-debugger is forbidden. */
// Prose mentioning @ts-nocheck is not a directive.
`,
  );
  assert.deepEqual(findings, []);
});

await test("directive policy accepts documented single-site operations in their intended scope", () => {
  const cases = [
    ["src/connections.ts", `// ${sdkDirective}\nclient.onclose = resolve;`],
    [
      "src/connections.ts",
      `/* ${sdkDirective} */\nconnection.client.onclose = () => {\n  ended?.();\n};`,
    ],
    ...["test-d", "spec-d"].flatMap((suffix) =>
      ["ts", "mts", "cts"].map((extension) => [
        `test/contracts.${suffix}.${extension}`,
        `// ${typeTestReason}`,
      ]),
    ),
  ];
  for (const [file, comment] of cases) {
    assert.ok(file !== undefined && comment !== undefined);
    assert.deepEqual(checkSource(file, `${comment}\nexport const value = 1;\n`).findings, [], file);
  }
});

await test("directive policy rejects blanket, obscured and out-of-scope suppressions", () => {
  /** @type {readonly (readonly [file: string, comment: string, reason: RegExp, line?: number])[]} */
  const cases = [
    [
      "src/connections.ts",
      `/* oxlint-disable-next-line unicorn/prefer-add-event-listener\n no-debugger ${sdkCallback} */`,
      multilineReason,
      1,
    ],
    [
      "src/connections.ts",
      `/* oxlint-disable-next-line unicorn/prefer-add-event-listener ${sdkCallback}\n */`,
      multilineReason,
      1,
    ],
    [
      "src/connections.ts",
      `// oxlint-disable-line unicorn/prefer-add-event-listener ${sdkCallback}`,
      lintReason,
    ],
    [
      "src/connections.ts",
      `// eslint-disable-next-line unicorn/prefer-add-event-listener ${sdkCallback}`,
      lintReason,
    ],
    ["src/probe.ts", "// oxlint-disable", lintReason],
    ["src/connections.ts", `// ${sdkDirective}\nother.onclose = resolve;`, lintReason],
    [
      "src/connections.ts",
      `// oxlint-disable-next-line unicorn/prefer-add-event-listener no-debugger ${sdkCallback}\nclient.onclose = resolve;`,
      lintReason,
    ],
    ["src/probe.ts", "// oxlint-enable unicorn/prefer-add-event-listener", lintReason],
    [
      "src/connections.ts",
      `// oxlint-disable-next-line unicorn/prefer-add-event-listener, no-debugger ${sdkCallback}`,
      lintReason,
    ],
    [
      "src/connections.ts",
      `// oxlint-disable-next-line typescript/no-unsafe-call ${sdkCallback}`,
      lintReason,
    ],
    [
      "src/connections.ts",
      `// oxlint-disable-next-line no-await-in-loop ${sdkCallback}`,
      lintReason,
    ],
    [
      "src/connections.ts",
      "// oxlint-disable-next-line unicorn/prefer-add-event-listener -- The MCP Client exposes onclose.",
      lintReason,
    ],
    [
      "src/connections.ts",
      "// oxlint-disable-next-line unicorn/prefer-add-event-listener -- QX-001: intentionally disabled",
      lintReason,
    ],
    [
      "src/connections.ts",
      "// The MCP Client exposes onclose.\n// oxlint-disable-next-line unicorn/prefer-add-event-listener",
      lintReason,
      2,
    ],
    ["src/probe.ts", '/* oxlint no-debugger: "off" */', lintReason],
    ["src/probe.ts", '/* eslint no-debugger: "off" */', lintReason],
    [
      "src/probe.ts",
      `// oxlint-disable-next-line unicorn/prefer-add-event-listener ${sdkCallback}`,
      lintReason,
    ],
    [
      "src/connections.ts",
      `// oxlint-disable-next-line unicorn/prefer-add-event-listener ${sdkCallback.replace("QX-001", "QX-UNKNOWN")}`,
      lintReason,
    ],
    ["src/probe.ts", `// oxlint-disable-next-line no-await-in-loop ${sequencing}`, lintReason],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- QX-TEST: The plain callable exposes no mutable properties.",
      lintReason,
    ],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line typescript/no-unnecessary-condition -- QX-TEST: Cancellation may happen while persistence is paused.",
      lintReason,
    ],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line no-control-regex -- QX-TEST: This field rejects C0 control characters at its input boundary.",
      lintReason,
    ],
    ["src/probe.ts", "/**\n * @ts-ignore: Compiler escapes remain forbidden.\n */", typeReason, 2],
    ["src/probe.ts", "// @ts-ignoreSuffix", typeReason],
    ["src/probe.ts", "// @ts-nocheck_suffix", typeReason],
    ["src/probe.mjs", "// @TS-NOCHECK", typeReason],
    ["src/probe.mjs", "/// @ts-ignore", typeReason],
    ["src/probe.mjs", "/*** @ts-expect-error */", typeReason],
    ["src/probe.mjs", "/* comment\r ** @ts-ignore */", typeReason, 2],
    ["src/probe.ts", `// ${typeTestReason}`, typeReason],
    ["test/probe.test.ts", `// ${typeTestReason}`, typeReason],
    [
      "test/contracts.test-d.ts",
      "// @ts-expect-errorSuffix: A nonstring value must be rejected.",
      typeReason,
    ],
    ["test/contracts.test-d.ts", "// @ts-expect-error", typeReason],
    ["test/contracts.test-d.ts", "// @ts-expect-error: short", typeReason],
  ];
  for (const [file, comment, reason, line = 1] of cases) {
    const { findings } = checkSource(file, `${comment}\nexport const value = 1;\n`);
    assert.equal(findings.length, 1, `${file}: ${comment}`);
    const prefix = `${file}:${line}: `;
    const [finding] = findings;
    assert.ok(finding !== undefined && finding.startsWith(prefix), finding);
    assert.match(finding.slice(prefix.length), reason);
  }
});

await test("a second copy of the same approved operation is not another approved site", () => {
  const operation = `// ${sdkDirective}\nclient.onclose = resolve;\n`;
  const { findings } = checkSource("src/connections.ts", operation.repeat(2));
  assert.equal(findings.length, 1);
  assert.match(findings[0] ?? "", /:3: Duplicate QX-001/);
});

await test("directive policy fails closed on invalid source", () => {
  assert.throws(
    () => checkSource("src/probe.ts", "const = ;\n"),
    /^Error: src\/probe\.ts: Cannot inspect directives in invalid source:/,
  );
});

await test("directive policy CLI returns 0 on approved directives and 1 on violations", async (t) => {
  const clean = await checkCli(
    t,
    "src/connections.ts",
    `// ${sdkDirective}\nclient.onclose = resolve;\n`,
  );
  assert.equal(clean.status, 0);
  assert.equal(clean.stderr, "");

  const rejected = await checkCli(
    t,
    "src/probe.ts",
    "// oxlint-disable\nexport const value = 1;\n",
  );
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /^src\/probe\.ts:1: /);
  assert.match(rejected.stderr, lintReason);
});

await test("a repository scan rejects stale approvals even after the source file disappears", async (t) => {
  const missing = await checkCli(t, "src/probe.mjs", "export const value = 1;\n", true);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /src\/connections\.ts: Stale QX-001.*client\.onclose = resolve;/);
  const partial = await checkCli(
    t,
    "src/connections.ts",
    `// ${sdkDirective}\nclient.onclose = resolve;\n`,
    true,
  );
  assert.equal(partial.status, 1);
  assert.match(partial.stderr, /Stale QX-001.*connection\.client\.onclose/);
  assert.doesNotMatch(partial.stderr, /client\.onclose = resolve;/);
});
