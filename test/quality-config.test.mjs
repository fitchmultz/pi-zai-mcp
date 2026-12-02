import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("../scripts/check-lint-directives.mjs", import.meta.url));
const lintReason = /must name one approved rule and cite a recorded quality exception/;
const typeReason = /Compiler suppressions require a described @ts-expect-error/;
const multilineReason = /Lint directives must use a single-line comment/;
const sequencing = "-- QX-TEST: Wait for each journal write before starting the next one.";
const assertion = "-- QX-TEST: The preceding assertion makes payload validation fail closed.";
const sdkCallback = "-- QX-001: The MCP Client exposes onclose, not an EventTarget.";
const typeTestReason = "@ts-expect-error: A nonstring value must be rejected.";

/** @param {import("node:test").TestContext} t @param {string} file @param {string} source */
async function check(t, file, source) {
  const root = await mkdtemp(join(tmpdir(), "zai-directive-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), source);
  const result = spawnSync(process.execPath, [checker, file], { cwd: root, encoding: "utf8" });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.stdout, "");
  return result;
}

await test("directive policy inspects comments, not literals or prose", async (t) => {
  const result = await check(
    t,
    "src/probe.ts",
    `export const literal = "// oxlint-disable";
export const template = \`// @ts-ignore\`;
export const pattern = /oxlint-disable/;
/** Example: oxlint-disable-next-line no-debugger is forbidden. */
// Prose mentioning @ts-nocheck is not a directive.
`,
  );
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
});

await test("directive policy accepts documented single-site operations in their intended scope", async (t) => {
  const cases = [
    ["src/probe.ts", `// oxlint-disable-next-line no-await-in-loop ${sequencing}`],
    ["src/probe.ts", `/* oxlint-disable-next-line no-await-in-loop ${sequencing} */`],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- QX-TEST: The plain callable exposes no mutable properties.",
    ],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line typescript/no-unnecessary-condition -- QX-TEST: Cancellation may happen while persistence is paused.",
    ],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line no-control-regex -- QX-TEST: This field rejects C0 control characters at its input boundary.",
    ],
    [
      "src/connections.ts",
      `// oxlint-disable-next-line unicorn/prefer-add-event-listener ${sdkCallback}`,
    ],
    ...[
      "test/probe.test.ts",
      "test/probe.spec.ts",
      "src/__tests__/probe.ts",
      "scripts/smoke.mjs",
      "test/fixtures/vision-offline.mjs",
    ].map((file) => [
      file,
      `// oxlint-disable-next-line vitest/no-conditional-expect ${assertion}`,
    ]),
    ...["ts", "mts", "cts"].map((extension) => [
      `test/contracts.test-d.${extension}`,
      `// ${typeTestReason}`,
    ]),
  ];
  await Promise.all(
    cases.map(([file, comment]) => {
      assert.ok(file !== undefined && comment !== undefined);
      return t.test(`${file}: ${comment}`, async (child) => {
        const result = await check(child, file, `${comment}\nexport const value = 1;\n`);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, "");
      });
    }),
  );
});

await test("directive policy rejects blanket, obscured and out-of-scope suppressions", async (t) => {
  /** @type {readonly (readonly [file: string, comment: string, reason: RegExp, line?: number])[]} */
  const cases = [
    [
      "src/probe.ts",
      `/* oxlint-disable-next-line no-await-in-loop\n no-debugger ${sequencing} */`,
      multilineReason,
      1,
    ],
    [
      "src/probe.ts",
      `/* oxlint-disable-next-line no-await-in-loop ${sequencing}\n */`,
      multilineReason,
      1,
    ],
    ["src/probe.ts", `// oxlint-disable-line no-await-in-loop ${sequencing}`, lintReason],
    ["src/probe.ts", `// eslint-disable-next-line no-await-in-loop ${sequencing}`, lintReason],
    ["src/probe.ts", "// oxlint-disable", lintReason],
    ["src/probe.ts", "// oxlint-enable no-await-in-loop", lintReason],
    [
      "src/probe.ts",
      `// oxlint-disable-next-line no-await-in-loop, no-debugger ${sequencing}`,
      lintReason,
    ],
    [
      "src/probe.ts",
      `// oxlint-disable-next-line typescript/no-unsafe-call ${sequencing}`,
      lintReason,
    ],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line no-await-in-loop -- Wait for each journal write to finish.",
      lintReason,
    ],
    [
      "src/probe.ts",
      "// oxlint-disable-next-line no-await-in-loop -- QX-TEST: intentionally disabled",
      lintReason,
    ],
    [
      "src/probe.ts",
      "// Wait for each journal write to finish.\n// oxlint-disable-next-line no-await-in-loop",
      lintReason,
      2,
    ],
    ["src/probe.ts", '/* oxlint no-debugger: "off" */', lintReason],
    ["src/probe.ts", '/* eslint no-debugger: "off" */', lintReason],
    [
      "test/arbitrary.mjs",
      `// oxlint-disable-next-line vitest/no-conditional-expect ${assertion}`,
      lintReason,
    ],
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
    ["src/probe.ts", "/**\n * @ts-ignore: Compiler escapes remain forbidden.\n */", typeReason, 2],
    ["src/probe.ts", "// @ts-ignoreSuffix", typeReason],
    ["src/probe.ts", "// @ts-nocheck_suffix", typeReason],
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
  await Promise.all(
    cases.map(([file, comment, reason, line = 1]) =>
      t.test(`${file}: ${comment}`, async (child) => {
        const result = await check(child, file, `${comment}\nexport const value = 1;\n`);
        assert.equal(result.status, 1);
        const prefix = `${file}:${line}: `;
        assert.ok(result.stderr.startsWith(prefix), result.stderr);
        assert.equal(result.stderr.trimEnd().split("\n").length, 1);
        assert.match(result.stderr.slice(prefix.length), reason);
      }),
    ),
  );
});

await test("directive policy fails closed on invalid source", async (t) => {
  const result = await check(t, "src/probe.ts", "const = ;\n");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^src\/probe\.ts: Cannot inspect directives in invalid source:/);
});
