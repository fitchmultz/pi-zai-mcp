import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";
import {
  parsePackJsonOutput,
  validatePackedFiles,
  validateShippedImports,
} from "../scripts/check-packed-consumer.mjs";
import {
  checkWorkflowSource,
  validateImageRef,
  validateUsesRef,
} from "../scripts/check-workflow-pins.mjs";

const commit = `${"0123456789abcdef".repeat(2)}deadbeef`;
const digest = `sha256:${"0123456789abcdef".repeat(4)}`;
const checkout = `actions/checkout@${commit}`;
const sharedWorkflows = "fitchmultz/.github/.github/workflows/";
const sharedWorkflow = `${sharedWorkflows}ci.yml`;
const pinnedImage = `alpine@${digest}`;
const workflowPath = ".github/workflows/ci.yml";
const versionWorkflowPath = ".github/workflows/npm-version.yml";

nodeTest("workflow action references require immutable pins except for local paths", () => {
  for (const ref of [
    checkout,
    "./.github/actions/setup",
    "./.github/workflows/build.yml",
    `docker://${pinnedImage}`,
    `${sharedWorkflow}@${commit}`,
  ]) {
    assert.equal(validateUsesRef(ref), undefined, ref);
  }

  for (const [ref, diagnostic] of /** @type {const} */ ([
    ["actions/checkout@v7", /Third-party action.*40-char lowercase hex commit SHA/],
    [`actions/checkout@${commit.slice(0, 7)}`, /Third-party action.*40-char lowercase hex/],
    [`actions/checkout@${commit.toUpperCase()}`, /Third-party action.*40-char lowercase hex/],
    ["other/.github/.github/workflows/build.yml@main", /Third-party action/],
    [`${sharedWorkflow}@release`, /First-party reusable workflow.*full 40-char/],
    [`${sharedWorkflow}@main`, /First-party reusable workflow.*full 40-char/],
    ["docker://alpine:latest", /Docker action.*immutable.*digest/],
  ])) {
    assert.match(validateUsesRef(ref) ?? "", diagnostic, ref);
  }
});

nodeTest(
  "floating first-party reusable calls require explicit read-only access and no secrets",
  () => {
    for (const [workflow, job, shouldPass] of /** @type {const} */ ([
      ["permissions: read-all\n", "", true],
      ["permissions: {}\n", "", true],
      ["permissions: { contents: read, actions: none }\n", "    secrets: {}\n", true],
      ["permissions: write-all\n", "    permissions: { contents: read }\n", true],
      ["", "", false],
      ["permissions: write-all\n", "", false],
      ["permissions: { contents: write }\n", "", false],
      ["permissions: {}\n", "    permissions: { id-token: write }\n", false],
      ["permissions: read-all\n", "    secrets: inherit\n", false],
      ["permissions: {}\n", "    secrets: { KEY: '${{ secrets.KEY }}' }\n", false],
    ])) {
      const source = `${workflow}jobs:\n  check:\n    uses: ${sharedWorkflow}@main\n${job}`;
      const findings = checkWorkflowSource(workflowPath, source);
      if (shouldPass) {
        assert.deepEqual(findings, [], source);
      } else {
        assert.equal(findings.length, 1, source);
        assert.match(
          findings.join(),
          /jobs\.check\.uses: .*explicit read-only.*no secrets/,
          source,
        );
      }
    }
  },
);

nodeTest("container and service image references require a complete SHA-256 digest", () => {
  assert.equal(validateImageRef(pinnedImage), undefined);
  for (const image of ["alpine:latest", `alpine@${digest.slice(0, -1)}`]) {
    assert.match(validateImageRef(image) ?? "", /must be digest-pinned/, image);
  }
});

nodeTest("workflow scanning ignores comments, block scalars, and step with inputs", () => {
  const source = `jobs:
  test:
    runs-on: ubuntu-latest
    container:
      # image: alpine:latest
      image: "${pinnedImage}" # image: alpine:latest
    services:
      redis:
        image: redis@${digest}
    steps:
      # - uses: actions/checkout@v7
      - run: |
          uses: actions/checkout@v7
          services:
            image: redis:latest
      - uses: '${checkout}' # uses: actions/checkout@v7
        with:
          container: my-app
          services: redis:latest
          image: alpine:latest
`;
  assert.deepEqual(checkWorkflowSource(workflowPath, source), []);
});

nodeTest("workflow scanning reports actual unpinned actions and every container image form", () => {
  const source = `jobs:
  short-form:
    container: alpine:latest
    steps:
      - run: |
          uses: actions/checkout@ignored
      - uses: actions/checkout@v7
  mapping-form:
    container:
      image: node:26
    services:
      redis:
        image: redis:latest
`;
  const findings = checkWorkflowSource(workflowPath, source);
  assert.equal(findings.length, 4);
  const diagnostics = findings.join("\n");
  assert.match(diagnostics, /ci\.yml: jobs\.short-form\.container: .*alpine:latest.*digest-pinned/);
  assert.match(
    diagnostics,
    /ci\.yml: jobs\.short-form\.steps\[1\]\.uses: .*actions\/checkout@v7.*40-char lowercase hex/,
  );
  assert.match(
    diagnostics,
    /ci\.yml: jobs\.mapping-form\.container\.image: .*node:26.*digest-pinned/,
  );
  assert.match(
    diagnostics,
    /ci\.yml: jobs\.mapping-form\.services\.redis\.image: .*redis:latest.*digest-pinned/,
  );
});

nodeTest(
  "workflow scanning catches flow YAML, multiline scalars, quoted keys, and bad YAML",
  () => {
    const flowSource = `jobs:
  flow:
    services: { redis: { image: redis:latest } }
    steps: [{ uses: actions/checkout@v7 }]
  quoted-and-multiline:
    "uses": >-
      actions/reusable@v2
    steps:
      - "uses": >-
          actions/setup-node@v7
`;
    const findings = checkWorkflowSource(workflowPath, flowSource);
    assert.equal(findings.length, 4);
    const diagnostics = findings.join("\n");
    assert.match(diagnostics, /jobs\.flow\.services\.redis\.image: .*redis:latest.*digest-pinned/);
    assert.match(diagnostics, /jobs\.flow\.steps\[0\]\.uses: .*actions\/checkout@v7/);
    assert.match(diagnostics, /jobs\.quoted-and-multiline\.uses: .*actions\/reusable@v2/);
    assert.match(
      diagnostics,
      /jobs\.quoted-and-multiline\.steps\[0\]\.uses: .*actions\/setup-node@v7/,
    );

    const validMultiline = `jobs:
  pinned:
    steps:
      - "uses": >-
          ${checkout}
`;
    assert.deepEqual(checkWorkflowSource(workflowPath, validMultiline), []);

    const invalidYaml = checkWorkflowSource(workflowPath, "jobs:\n  broken: [unterminated\n");
    assert.equal(invalidYaml.length, 1);
    assert.match(invalidYaml[0] ?? "", /Failed to parse workflow YAML/);
  },
);

nodeTest("npm-version workflows require a top-level max queue without cancellation", () => {
  const concurrency = "concurrency:\n  group: npm-version\n";
  const queue = "  queue: max\n";
  const cancel = "  cancel-in-progress: false\n";
  assert.deepEqual(checkWorkflowSource(versionWorkflowPath, concurrency + queue + cancel), []);
  assert.deepEqual(checkWorkflowSource(workflowPath, concurrency), []);

  const missingQueue = checkWorkflowSource(versionWorkflowPath, concurrency + cancel);
  assert.equal(missingQueue.length, 1);
  assert.match(missingQueue.join(), /concurrency\.queue.*found missing/);

  const missingCancel = checkWorkflowSource(versionWorkflowPath, concurrency + queue);
  assert.equal(missingCancel.length, 1);
  assert.match(missingCancel.join(), /concurrency\.cancel-in-progress.*found missing/);

  const invalid = checkWorkflowSource(
    versionWorkflowPath,
    `${concurrency}  queue: min\n  cancel-in-progress: true\n`,
  );
  assert.equal(invalid.length, 2);
  assert.match(invalid.join("\n"), /concurrency\.queue.*found min/);
  assert.match(invalid.join("\n"), /concurrency\.cancel-in-progress.*found true/);
});

nodeTest("npm release and PR checks share one pinned automation revision", () => {
  const version = parseDocument(
    readFileSync(new URL("../.github/workflows/npm-version.yml", import.meta.url), "utf8"),
  );
  const release = parseDocument(
    readFileSync(new URL("../.github/workflows/npm-release.yml", import.meta.url), "utf8"),
  );
  const compatibility = parseDocument(
    readFileSync(new URL("../.github/workflows/pi-compatibility.yml", import.meta.url), "utf8"),
  );
  const audit = parseDocument(
    readFileSync(
      new URL("../.github/workflows/release-consumer-audit.yml", import.meta.url),
      "utf8",
    ),
  );
  /** @type {Set<string>} */
  const revisions = new Set();
  for (const [workflow, job] of /** @type {const} */ ([
    [version, "reconcile"],
    [release, "plan"],
    [release, "coverage"],
    [release, "prepare"],
    [release, "publish"],
    [compatibility, "compatibility"],
  ])) {
    const uses = workflow.getIn(["jobs", job, "uses"]);
    assert.ok(typeof uses === "string" && uses.startsWith(sharedWorkflows), job);
    const ref = uses.slice(uses.lastIndexOf("@") + 1);
    assert.match(ref, /^[0-9a-f]{40}$/u, job);
    revisions.add(ref);
  }
  assert.equal(revisions.size, 1);

  const planRef = "${{ needs.plan.outputs.automation-ref }}";
  for (const job of ["checks", "coverage", "prepare", "candidate", "publish"]) {
    assert.equal(release.getIn(["jobs", job, "with", "automation-ref"]), planRef, job);
  }
  assert.equal(release.getIn(["jobs", "qualification", "steps", 0, "with", "ref"]), planRef);
  assert.equal(
    audit.getIn(["jobs", "audit", "steps", 0, "with", "ref"]),
    "${{ inputs.automation-ref }}",
  );
  assert.equal(release.getIn(["jobs", "plan", "with", "automation-ref"]), undefined);
  assert.equal(version.getIn(["jobs", "reconcile", "with", "automation-ref"]), undefined);
  assert.equal(
    compatibility.getIn(["jobs", "compatibility", "with", "automation-ref"]),
    "${{ inputs.automation-ref }}",
  );
});

const rootFiles = ["package.json", "README.md", "LICENSE", "CHANGELOG.md"];
const entrypoints = ["extensions/zai-mcp-search.ts", "extensions/zai-mcp-status.ts"];
const packedFiles = [...rootFiles, ...entrypoints, "src/index.ts"];

nodeTest("packed tarballs include all required root files and manifest entrypoints", () => {
  assert.deepEqual(
    validatePackedFiles(
      packedFiles,
      entrypoints.map((name) => `./${name}`),
    ),
    [],
  );
  for (const file of rootFiles) {
    assert.deepEqual(
      validatePackedFiles(
        packedFiles.filter((name) => name !== file),
        entrypoints,
      ),
      [`Packed tarball is missing required file "${file}".`],
    );
  }
  for (const file of entrypoints) {
    assert.deepEqual(
      validatePackedFiles(
        packedFiles.filter((name) => name !== file),
        entrypoints,
      ),
      [`Packed tarball is missing declared pi.extensions entry "${file}".`],
    );
  }
});

nodeTest("packed tarballs enforce a strict allowlist and reject declarations or leaks", () => {
  for (const declaration of ["src/index.d.ts", "src/types.d.mts", "src/types.d.cts"]) {
    assert.deepEqual(validatePackedFiles([...packedFiles, declaration], entrypoints), [
      `Packed tarball must not contain handwritten declaration file "${declaration}".`,
    ]);
  }
  for (const file of [
    "tsconfig.json",
    ".NPMRC",
    "node_modules/yaml/index.js",
    "src/node_modules/leak.js",
    "src/.env.local",
    "src/.DS_Store",
    ".fitchhub/standards-record.json",
    "tools/check-size.sh",
    "scripts/check-packed-consumer.mjs",
    "test/quality-gates.test.mjs",
    "docs/development.md",
    ".npmrc",
    ".env",
    "AGENTS.md",
  ]) {
    assert.deepEqual(validatePackedFiles([...packedFiles, file], entrypoints), [
      `Packed tarball contains disallowed path "${file}".`,
    ]);
  }
});

nodeTest(
  "shipped-import audit allows runtime deps, peers, node builtins, and relative paths",
  () => {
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
const pkg = req("../package.json");
const bin = req.resolve("@z_ai/mcp-server/package.json");
const client = await import("@modelcontextprotocol/client");
const stdio = await import("@modelcontextprotocol/client/stdio");
export type T = Theme;
export { Type, helper, pkg, bin, client, stdio };
`;
    assert.deepEqual(validateShippedImports("src/ok.ts", validSource, allowed), []);
  },
);

nodeTest("shipped-import audit rejects devDependencies across static, dynamic, and require", () => {
  const allowed = new Set(["@modelcontextprotocol/client", "typebox"]);
  const badSource = `
import { parse } from "yaml";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
export { parseSync } from "oxc-parser";
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
const a = req("tsrs");
const b = createRequire(import.meta.url).resolve("oxlint");
const c = await import("oxfmt");
export type S = Server;
export { parse, a, b, c };
`;
  const findings = validateShippedImports("src/bad.ts", badSource, allowed);
  assert.equal(findings.length, 6);
  const text = findings.join("\n");
  assert.match(text, /"yaml"/);
  assert.match(text, /"@modelcontextprotocol\/sdk\/server\/index\.js"/);
  assert.match(text, /"oxc-parser"/);
  assert.match(text, /"tsrs"/);
  assert.match(text, /"oxlint"/);
  assert.match(text, /"oxfmt"/);
});

nodeTest("shipped-import audit rejects non-static dynamic import and require specifiers", () => {
  const allowed = new Set(["@modelcontextprotocol/client", "@z_ai/mcp-server"]);
  const dynamicSource = `
import { createRequire } from "node:module";
const req = createRequire(import.meta.url);
export async function load(name: string) {
  const a = await import(name);
  const b = req(name);
  const c = req.resolve(\`\${name}/package.json\`);
  const d = require(name);
  const e = require.resolve(name);
  return { a, b, c, d, e };
}
`;
  const findings = validateShippedImports("src/dynamic.ts", dynamicSource, allowed);
  assert.equal(findings.length, 5);
  assert.equal(findings.filter((line) => /non-static dynamic import\(\)/.test(line)).length, 1);
  assert.equal(findings.filter((line) => /non-static require\(\)/.test(line)).length, 2);
  assert.equal(findings.filter((line) => /non-static require\.resolve\(\)/.test(line)).length, 2);
});

nodeTest("shipped-import audit catches @z_ai/mcp-server in the real src/servers.ts source", () => {
  const serversPath = fileURLToPath(new URL("../src/servers.ts", import.meta.url));
  const serversSource = readFileSync(serversPath, "utf8");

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

nodeTest("npm pack metadata accepts array and keyed object output", () => {
  const filename = "pi-zai-mcp-1.0.0.tgz";
  const pack = { filename, files: packedFiles.map((path) => ({ path, size: 1 })) };
  const expected = { filename, files: packedFiles };
  assert.deepEqual(parsePackJsonOutput([pack]), expected);
  assert.deepEqual(parsePackJsonOutput({ "pi-zai-mcp@1.0.0": pack }), expected);
});

nodeTest("npm pack metadata rejects malformed output and file entries", () => {
  const pack = { filename: "pi-zai-mcp-1.0.0.tgz", files: [{ path: "package.json" }] };
  for (const [output, diagnostic] of /** @type {const} */ ([
    [null, /expected an array or object/],
    [[], /exactly 1 packed tarball/],
    [[pack, pack], /exactly 1 packed tarball/],
    [[null], /expected an object/],
    [[{ ...pack, filename: " " }], /valid tarball filename/],
    [[{ ...pack, files: {} }], /missing the files array/],
    [[{ ...pack, files: [{}] }], /missing a string path/],
    [[{ ...pack, files: [{ path: 123 }] }], /missing a string path/],
  ])) {
    assert.throws(() => parsePackJsonOutput(output), diagnostic);
  }
});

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

/** @param {string} root @param {object} waiver */
function runWaiverGate(root, waiver) {
  const record = {
    standards: [
      {
        slug: "agent-baseline",
        version: "v1.9",
        url: "https://fitchhub.com/standards/agent-baseline/v1.9.md",
      },
    ],
    waivers: [waiver],
  };
  const file = join(root, "standards-record.json");
  writeFileSync(file, JSON.stringify(record));
  return runGate(process.execPath, [waiverChecker, "--file", file, "--today", "2026-12-31"], root);
}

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
  const accepted = runWaiverGate(root, waiver);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(accepted.stderr, "");

  for (const [override, diagnostic] of /** @type {const} */ ([
    [{ decisionRef: undefined }, /decisionRef: required when decidedBy is present/],
    [{ program: " " }, /program: must be a non-empty string/],
    [{ scope: ".github/workflows" }, /requires an exact \.github\/workflows/],
    [{ scope: untrackedScope }, /other\.yaml" is not a Git-tracked workflow file/],
  ])) {
    const rejected = runWaiverGate(root, { ...waiver, ...override });
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, diagnostic);
  }
});
