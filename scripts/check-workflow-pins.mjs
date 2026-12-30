#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";

const FULL_SHA_RE = /^[0-9a-f]{40}$/u;
const SHA256_DIGEST_RE = /@sha256:[0-9a-f]{64}$/u;
const ACTION_TARGET_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^\s@]+)?$/u;
const FIRST_PARTY_WORKFLOW_PREFIX = "fitchmultz/.github/.github/workflows/";

/**
 * @param {unknown} value
 * @returns {value is Readonly<Record<string, unknown>>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function formatScalarValue(value) {
  if (value === undefined) {
    return "missing";
  }
  if (typeof value === "string") {
    return value === "true" || value === "false" ? JSON.stringify(value) : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/**
 * @param {string} ref
 * @returns {string | undefined}
 */
export function validateUsesRef(ref) {
  const trimmed = ref.trim();
  if (trimmed.length === 0) {
    return "Empty uses: reference.";
  }
  if (trimmed.startsWith("./")) {
    if (/\s/u.test(trimmed)) {
      return `Invalid local workflow reference "${trimmed}".`;
    }
    return undefined;
  }
  if (trimmed.startsWith("docker://")) {
    if (/^docker:\/\/[^\s]+@sha256:[0-9a-f]{64}$/u.test(trimmed)) {
      return undefined;
    }
    return `Docker action "${trimmed}" must be pinned to an immutable @sha256:<64-hex> digest.`;
  }
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === trimmed.length - 1) {
    return `Action reference "${trimmed}" is missing a pinned @<40-hex-sha> revision.`;
  }
  const target = trimmed.slice(0, atIndex);
  const pin = trimmed.slice(atIndex + 1);
  if (!ACTION_TARGET_RE.test(target)) {
    return `Malformed action reference "${trimmed}".`;
  }
  if (FULL_SHA_RE.test(pin)) {
    return undefined;
  }
  if (target.startsWith(FIRST_PARTY_WORKFLOW_PREFIX)) {
    if (pin === "main") {
      return undefined;
    }
    return `First-party reusable workflow "${trimmed}" must use @main (approved waiver) or a 40-char commit SHA.`;
  }
  return `Third-party action "${trimmed}" must be pinned to a full 40-char lowercase hex commit SHA.`;
}

/**
 * @param {string} image
 * @returns {string | undefined}
 */
export function validateImageRef(image) {
  const trimmed = image.trim();
  if (trimmed.length === 0 || /\s/u.test(trimmed) || !SHA256_DIGEST_RE.test(trimmed)) {
    return `Container/service image "${trimmed}" must be digest-pinned with @sha256:<64-hex>.`;
  }
  return undefined;
}

/**
 * @param {string} filePath
 * @returns {boolean}
 */
function isNpmVersionWorkflow(filePath) {
  const normalized = filePath.replaceAll("\\", "/");
  return (
    normalized === ".github/workflows/npm-version.yml" ||
    path.posix.basename(normalized) === "npm-version.yml"
  );
}

/**
 * @param {string} filePath
 * @param {string} jobId
 * @param {unknown} container
 * @param {string[]} findings
 */
function checkJobContainer(filePath, jobId, container, findings) {
  if (container === undefined) {
    return;
  }
  if (typeof container === "string") {
    const error = validateImageRef(container);
    if (error !== undefined) {
      findings.push(`${filePath}: jobs.${jobId}.container: ${error}`);
    }
    return;
  }
  if (!isRecord(container)) {
    findings.push(`${filePath}: jobs.${jobId}.container must be a string or mapping.`);
    return;
  }
  const image = container["image"];
  if (typeof image !== "string") {
    findings.push(`${filePath}: jobs.${jobId}.container.image must be a string.`);
    return;
  }
  const error = validateImageRef(image);
  if (error !== undefined) {
    findings.push(`${filePath}: jobs.${jobId}.container.image: ${error}`);
  }
}

/**
 * @param {string} filePath
 * @param {string} jobId
 * @param {unknown} services
 * @param {string[]} findings
 */
function checkJobServices(filePath, jobId, services, findings) {
  if (services === undefined) {
    return;
  }
  if (!isRecord(services)) {
    findings.push(`${filePath}: jobs.${jobId}.services must be a mapping.`);
    return;
  }
  for (const [serviceId, service] of Object.entries(services)) {
    if (!isRecord(service)) {
      findings.push(`${filePath}: jobs.${jobId}.services.${serviceId} must be a mapping.`);
      continue;
    }
    const image = service["image"];
    if (typeof image !== "string") {
      findings.push(`${filePath}: jobs.${jobId}.services.${serviceId}.image must be a string.`);
      continue;
    }
    const error = validateImageRef(image);
    if (error !== undefined) {
      findings.push(`${filePath}: jobs.${jobId}.services.${serviceId}.image: ${error}`);
    }
  }
}

/**
 * @param {string} filePath
 * @param {string} jobId
 * @param {unknown} steps
 * @param {string[]} findings
 */
function checkJobSteps(filePath, jobId, steps, findings) {
  if (steps === undefined) {
    return;
  }
  if (!Array.isArray(steps)) {
    findings.push(`${filePath}: jobs.${jobId}.steps must be a sequence.`);
    return;
  }
  for (let i = 0; i < steps.length; i += 1) {
    /** @type {unknown} */
    const step = steps[i];
    if (!isRecord(step) || step["uses"] === undefined) {
      continue;
    }
    const uses = step["uses"];
    if (typeof uses !== "string") {
      findings.push(`${filePath}: jobs.${jobId}.steps[${String(i)}].uses must be a string.`);
      continue;
    }
    const error = validateUsesRef(uses);
    if (error !== undefined) {
      findings.push(`${filePath}: jobs.${jobId}.steps[${String(i)}].uses: ${error}`);
    }
  }
}

/**
 * @param {string} filePath
 * @param {unknown} rawJobs
 * @param {string[]} findings
 */
function checkJobs(filePath, rawJobs, findings) {
  if (rawJobs === undefined) {
    return;
  }
  if (!isRecord(rawJobs)) {
    findings.push(`${filePath}: Workflow "jobs" section must be a mapping.`);
    return;
  }
  for (const [jobId, job] of Object.entries(rawJobs)) {
    if (!isRecord(job)) {
      findings.push(`${filePath}: jobs.${jobId} must be a mapping.`);
      continue;
    }
    const jobUses = job["uses"];
    if (jobUses !== undefined) {
      if (typeof jobUses !== "string") {
        findings.push(`${filePath}: jobs.${jobId}.uses must be a string.`);
      } else {
        const error = validateUsesRef(jobUses);
        if (error !== undefined) {
          findings.push(`${filePath}: jobs.${jobId}.uses: ${error}`);
        }
      }
    }
    checkJobContainer(filePath, jobId, job["container"], findings);
    checkJobServices(filePath, jobId, job["services"], findings);
    checkJobSteps(filePath, jobId, job["steps"], findings);
  }
}

/**
 * @param {string} filePath
 * @param {unknown} concurrency
 * @param {string[]} findings
 */
function checkNpmVersionConcurrency(filePath, concurrency, findings) {
  const queueValue = isRecord(concurrency) ? concurrency["queue"] : undefined;
  const cancelValue = isRecord(concurrency) ? concurrency["cancel-in-progress"] : undefined;
  if (queueValue !== "max") {
    findings.push(
      `${filePath}: expected top-level concurrency.queue to be "max" (found ${formatScalarValue(queueValue)}).`,
    );
  }
  if (cancelValue !== false) {
    findings.push(
      `${filePath}: expected top-level concurrency.cancel-in-progress to be false (found ${formatScalarValue(cancelValue)}).`,
    );
  }
}

/**
 * @param {string} filePath
 * @param {string} source
 * @returns {string[]}
 */
export function checkWorkflowSource(filePath, source) {
  /** @type {unknown} */
  let doc;
  try {
    doc = parse(source);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown YAML parse error";
    return [`${filePath}: Failed to parse workflow YAML: ${detail}`];
  }

  if (!isRecord(doc)) {
    return [`${filePath}: Workflow YAML document must be a mapping.`];
  }

  /** @type {string[]} */
  const findings = [];
  checkJobs(filePath, doc["jobs"], findings);
  if (isNpmVersionWorkflow(filePath)) {
    checkNpmVersionConcurrency(filePath, doc["concurrency"], findings);
  }
  return findings;
}

/**
 * @param {string} filePath
 * @returns {boolean}
 */
function isRegularFile(filePath) {
  try {
    return lstatSync(filePath).isFile();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

/**
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function listDefaultWorkflowFiles(repoRoot) {
  const result = spawnSync("git", ["ls-files", "-z", ".github/workflows"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (result.error !== undefined) {
    throw new Error(`Failed to run git ls-files: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = result.stderr.trim();
    throw new Error(`git ls-files failed${detail.length > 0 ? `: ${detail}` : "."}`);
  }
  return result.stdout
    .split("\0")
    .filter(
      (entry) =>
        /^\.github\/workflows\/.+\.ya?ml$/u.test(entry) &&
        isRegularFile(path.resolve(repoRoot, entry)),
    );
}

/**
 * @param {readonly string[]} argv
 * @returns {number}
 */
function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stderr.write(
      "Usage: check-workflow-pins.mjs [WORKFLOW_FILE ...]\n\n" +
        "Verify third-party action 40-char SHA pins, first-party reusable workflow policy,\n" +
        "container/service image sha256 digests, and npm-version.yml concurrency invariants.\n",
    );
    return 0;
  }
  const unknownOption = argv.find((arg) => arg.startsWith("-"));
  if (unknownOption !== undefined) {
    process.stderr.write(`Unknown option: ${unknownOption}\n`);
    return 1;
  }

  const repoRoot = process.cwd();
  const files = argv.length > 0 ? [...argv] : listDefaultWorkflowFiles(repoRoot);
  if (files.length === 0) {
    process.stderr.write("No workflow files found to verify.\n");
    return 1;
  }

  /** @type {string[]} */
  const findings = [];
  for (const file of files) {
    const fullPath = path.resolve(repoRoot, file);
    const source = readFileSync(fullPath, "utf8");
    findings.push(...checkWorkflowSource(file, source));
  }

  if (findings.length > 0) {
    for (const finding of findings) {
      process.stderr.write(`${finding}\n`);
    }
    return 1;
  }
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown error";
    process.stderr.write(`${detail}\n`);
    process.exitCode = 1;
  }
}
