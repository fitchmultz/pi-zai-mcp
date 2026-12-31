import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";

const sizeChecker = fileURLToPath(new URL("../tools/check-size.sh", import.meta.url));
const waiverChecker = fileURLToPath(new URL("../tools/check-waivers.mjs", import.meta.url));

/** @param {string} command @param {string[]} args @param {string} root */
function runGate(command, args, root) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.stdout, "");
  return result;
}

/** @param {string} root @param {readonly object[]} waivers */
function runWaiverGate(root, waivers) {
  const record = {
    standards: [
      {
        slug: "agent-baseline",
        version: "v1.9",
        url: "https://fitchhub.com/standards/agent-baseline/v1.9.md",
      },
    ],
    waivers,
  };
  const file = join(root, "standards-record.json");
  writeFileSync(file, JSON.stringify(record));
  return runGate(process.execPath, [waiverChecker, "--file", file, "--today", "2026-12-31"], root);
}

nodeTest("size gate accepts mixed-case Git attribute values only when truthy", () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "zai-size-gate-"));
  const root = fixture.path;
  execFileSync("git", ["init", "--quiet", "--template="], { cwd: root });
  const attributes = [
    "generated.ts linguist-generated=tRuE",
    "vendored.ts linguist-vendored=yEs",
    "table.ts size-exempt=tAbLe",
    "owned.ts size-exempt=fAlSe",
  ];
  writeFileSync(join(root, ".gitattributes"), `${attributes.join("\n")}\n`);
  const oversized = `${"x\n".repeat(1_000)}${"x".repeat(47_153)}`;
  for (const file of ["generated.ts", "vendored.ts", "table.ts", "owned.ts"]) {
    writeFileSync(join(root, file), oversized);
  }

  const result = runGate("sh", [sizeChecker], root);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "owned.ts: 49153 bytes (limit 49152), 1001 lines (limit 1000)\n");
});

nodeTest("the standards record requires literal HTTPS URLs before URL normalization", () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "zai-record-"));
  const file = join(fixture.path, "record.json");
  writeFileSync(
    file,
    JSON.stringify({
      $schema: "https:example.com/schema",
      standards: [{ slug: "agent-baseline", version: "v1.9", url: "https:example.com" }],
      waivers: [],
    }),
  );
  const rejected = runGate(process.execPath, [waiverChecker, "--file", file], fixture.path);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /record\.\$schema: must be a valid https:/);
  assert.match(rejected.stderr, /standards\[0\]\.url: must be a valid https:/);
});

nodeTest("waiver gate validates delegated decisions and exact tracked workflow scopes", () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "zai-waiver-gate-"));
  const root = fixture.path;
  execFileSync("git", ["init", "--quiet", "--template="], { cwd: root });
  const scope = ".github/workflows/build.yml";
  const untrackedScope = ".github/workflows/other.yaml";
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(join(root, scope), "jobs: {}\n");
  writeFileSync(join(root, untrackedScope), "jobs: {}\n");
  execFileSync("git", ["add", "--", scope], { cwd: root });

  const waiver = {
    id: "workflow-pin",
    rule: "agent-baseline/workflow-pin",
    scope,
    approvedBy: "Fixture repository owner",
    decisionRef: "FIXTURE-1",
    decidedBy: "Fixture delegate",
    approvedAt: "2026-12-30",
    expiresOn: "2027-01-01",
    reason: "Test an approved workflow-pin waiver record.",
    compensatingCheck: "Fixture checks the waiver schema.",
  };
  const accepted = runWaiverGate(root, [waiver]);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(accepted.stderr, "");

  const rejected = runWaiverGate(root, [
    { ...waiver, id: "missing-ref", decisionRef: undefined },
    { ...waiver, id: "blank-program", program: " " },
    { ...waiver, id: "dir-scope", scope: ".github/workflows" },
    { ...waiver, id: "untracked-scope", scope: untrackedScope },
  ]);
  assert.equal(rejected.status, 1);
  const lines = rejected.stderr.trim().split("\n");
  assert.equal(lines.length, 4);
  for (const [index, diagnostic] of /** @type {const} */ ([
    [0, /waivers\[0\]\.decisionRef: required when decidedBy is present/],
    [1, /waivers\[1\]\.program: must be a non-empty string/],
    [2, /waivers\[2\]\.scope: .*requires an exact \.github\/workflows/],
    [3, /Waiver untracked-scope.*other\.yaml" is not a Git-tracked workflow file/],
  ])) {
    assert.match(lines[index] ?? "", diagnostic);
  }
});
