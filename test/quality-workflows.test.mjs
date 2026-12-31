import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test as nodeTest } from "node:test";
import { parseDocument } from "yaml";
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

nodeTest("workflow action and image references require immutable pins", () => {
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

  assert.equal(validateImageRef(pinnedImage), undefined);
  for (const image of ["alpine:latest", `alpine@${digest.slice(0, -1)}`]) {
    assert.match(validateImageRef(image) ?? "", /must be digest-pinned/, image);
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

nodeTest("workflow scanning ignores comments, block scalars, and valid multiline forms", () => {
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
      - "uses": >-
          ${checkout}
        with:
          container: my-app
          services: redis:latest
          image: alpine:latest
`;
  assert.deepEqual(checkWorkflowSource(workflowPath, source), []);
});

nodeTest("workflow scanning reports unpinned actions, images, flow YAML, and parse errors", () => {
  const source = `jobs:
  short-form:
    container: alpine:latest
    steps:
      - run: |
          uses: actions/checkout@ignored
      - uses: actions/checkout@v7
  mapping-and-flow:
    container: { image: node:26 }
    services: { redis: { image: redis:latest } }
    steps: [{ uses: actions/setup-node@v7 }]
  quoted-multiline:
    "uses": >-
      actions/reusable@v2
    steps:
      - "uses": >-
          actions/cache@v5
`;
  const findings = checkWorkflowSource(workflowPath, source);
  const expected = [
    /ci\.yml: jobs\.short-form\.container: .*alpine:latest.*digest-pinned/,
    /ci\.yml: jobs\.short-form\.steps\[1\]\.uses: .*actions\/checkout@v7.*40-char lowercase hex/,
    /ci\.yml: jobs\.mapping-and-flow\.container\.image: .*node:26.*digest-pinned/,
    /ci\.yml: jobs\.mapping-and-flow\.services\.redis\.image: .*redis:latest.*digest-pinned/,
    /ci\.yml: jobs\.mapping-and-flow\.steps\[0\]\.uses: .*actions\/setup-node@v7/,
    /ci\.yml: jobs\.quoted-multiline\.uses: .*actions\/reusable@v2/,
    /ci\.yml: jobs\.quoted-multiline\.steps\[0\]\.uses: .*actions\/cache@v5/,
  ];
  assert.equal(findings.length, expected.length);
  const diagnostics = findings.join("\n");
  for (const pattern of expected) {
    assert.match(diagnostics, pattern);
  }

  const invalidYaml = checkWorkflowSource(workflowPath, "jobs:\n  broken: [unterminated\n");
  assert.equal(invalidYaml.length, 1);
  assert.match(invalidYaml[0] ?? "", /Failed to parse workflow YAML/);
});

nodeTest("npm-version workflows require a top-level max queue without cancellation", () => {
  const base = "concurrency:\n  group: npm-version\n";
  const queue = "  queue: max\n";
  const cancel = "  cancel-in-progress: false\n";

  assert.deepEqual(checkWorkflowSource(versionWorkflowPath, base + queue + cancel), []);
  assert.deepEqual(checkWorkflowSource(workflowPath, base), []);

  for (const [source, patterns] of /** @type {const} */ ([
    [base + cancel, [/concurrency\.queue.*found missing/]],
    [base + queue, [/concurrency\.cancel-in-progress.*found missing/]],
    [
      `${base}  queue: min\n  cancel-in-progress: true\n`,
      [/concurrency\.queue.*found min/, /concurrency\.cancel-in-progress.*found true/],
    ],
  ])) {
    const findings = checkWorkflowSource(versionWorkflowPath, source);
    assert.equal(findings.length, patterns.length, source);
    const diagnostics = findings.join("\n");
    for (const pattern of patterns) {
      assert.match(diagnostics, pattern, source);
    }
  }
});

nodeTest("npm release and PR checks share one pinned automation revision", () => {
  /** @param {string} name */
  const readWorkflow = (name) =>
    parseDocument(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8"));

  const version = readWorkflow("npm-version.yml");
  const release = readWorkflow("npm-release.yml");
  const compatibility = readWorkflow("pi-compatibility.yml");
  const audit = readWorkflow("release-consumer-audit.yml");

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
  const inputRef = "${{ inputs.automation-ref }}";
  for (const job of ["checks", "coverage", "prepare", "candidate", "publish"]) {
    assert.equal(release.getIn(["jobs", job, "with", "automation-ref"]), planRef, job);
  }
  for (const [workflow, path, expected, label] of /** @type {const} */ ([
    [release, ["jobs", "qualification", "steps", 0, "with", "ref"], planRef, "qualification"],
    [audit, ["jobs", "audit", "steps", 0, "with", "ref"], inputRef, "audit"],
    [compatibility, ["jobs", "compatibility", "with", "automation-ref"], inputRef, "compatibility"],
    [release, ["jobs", "plan", "with", "automation-ref"], undefined, "plan"],
    [version, ["jobs", "reconcile", "with", "automation-ref"], undefined, "reconcile"],
  ])) {
    assert.equal(workflow.getIn(path), expected, label);
  }
});
