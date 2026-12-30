import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseSync } from "oxc-parser";

const sourceExtension = /\.(?:[cm]?[jt]sx?)$/;
const lintDirective = /^(?:(?:oxlint|eslint)-(?:disable|enable)|eslint-env\b)/i;
const inlineLintConfig =
  /^(?:(?:oxlint|eslint)-(?:disable|enable|env)\b|(?:oxlint|eslint)\s+(?:[a-z0-9-]+(?:\/[a-z0-9-]+)?\s*:|global\b|globals\b))/i;
const lineBreak = /\r\n|[\r\n\u2028\u2029]/;
const typeDirective = /^@ts-(?:ignore|nocheck|expect-error)/i;
const typeTestFile = /\.(?:test|spec)-d\.(?:tsx?|[cm]ts)$/;
const describedExpectation = /^@ts-expect-error(?=\s|:)\s*:?\s*(.+)$/;
const describedDisable = /^oxlint-disable-next-line\s+[a-z0-9-]+(?:\/[a-z0-9-]+)?\s+--\s+(.+)$/;
const boilerplateReason =
  /^(?:intentionally (?:disabled|empty)|lint (?:exception|suppression)|needed (?:for|to)|ignore (?:this|the) (?:error|rule)|(?:required|needed) (?:here|for this (?:line|test))|false positive)[.!]?$/i;

/** @param {string} path @returns {boolean} */
function isRegularFile(path) {
  try {
    return lstatSync(path).isFile();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

/** @returns {string[]} */
function gitSourceFiles() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  })
    .split("\0")
    .filter((path) => sourceExtension.test(path) && isRegularFile(path));
}

/** @param {string} path @returns {Promise<string[]>} */
async function explicitSourceFiles(path) {
  if (!(await stat(path)).isDirectory()) {
    if (!sourceExtension.test(path)) {
      throw new Error(`Not a JavaScript or TypeScript source file: ${path}`);
    }
    return [path];
  }
  const entries = await readdir(path, { withFileTypes: true });
  const children = await Promise.all(
    entries.map(async (entry) => {
      if (entry.isSymbolicLink() || entry.name === "node_modules" || entry.name === ".git") {
        return [];
      }
      const child = join(path, entry.name);
      return entry.isDirectory() || sourceExtension.test(entry.name)
        ? explicitSourceFiles(child)
        : [];
    }),
  );
  return children.flat();
}

/** @param {string} reason @returns {boolean} */
function usefulReason(reason) {
  const text = reason.trim().replace(/\s+/g, " ");
  return (
    text.replace(/[^\p{L}\p{N}]/gu, "").length >= 10 &&
    !boilerplateReason.test(text) &&
    !lintDirective.test(text) &&
    !typeDirective.test(text)
  );
}

/**
 * @param {string} path
 * @param {import("oxc-parser").Comment} comment
 * @param {string} text
 * @returns {boolean}
 */
function isDescribedTypeExpectation(path, comment, text) {
  const canonical = comment.type === "Block" ? text.replace(/^\*+\s*/, "") : text;
  const description = describedExpectation.exec(canonical)?.[1];
  return (
    !lineBreak.test(comment.value) &&
    typeTestFile.test(path) &&
    description !== undefined &&
    usefulReason(description)
  );
}

/**
 * @param {string} path
 * @param {string} source
 * @param {import("oxc-parser").Comment} comment
 * @param {string} line
 * @returns {string | undefined}
 */
function directiveViolation(path, source, comment, line) {
  const text = line.trim();
  const directive = text.replace(/^[*/]+\s*/, "");
  if (typeDirective.test(directive)) {
    if (isDescribedTypeExpectation(path, comment, text)) {
      return;
    }
    return "Compiler suppressions require a described @ts-expect-error in a dedicated *.test-d or *.spec-d type test.";
  }
  if (
    lintDirective.test(directive) ||
    (comment.type === "Block" && inlineLintConfig.test(directive))
  ) {
    const reason = describedDisable.exec(text)?.[1];
    if (
      comment.type === "Line" &&
      reason !== undefined &&
      usefulReason(reason) &&
      source.slice(0, comment.start).split(lineBreak).at(-1)?.trim() === ""
    ) {
      return;
    }
    return "Lint directives must use a standalone // oxlint-disable-next-line <rule> -- <specific reason> comment.";
  }
  return;
}

/** @param {string} path @param {string} source @returns {string[]} */
export function checkSource(path, source) {
  const parsed = parseSync(path, source);
  if (parsed.errors.length > 0) {
    throw new Error(
      `${path}: Cannot inspect directives in invalid source: ${parsed.errors.map((error) => error.message).join("; ")}`,
    );
  }
  /** @type {string[]} */
  const findings = [];
  for (const comment of parsed.comments) {
    for (const [offset, line] of comment.value.split(lineBreak).entries()) {
      const violation = directiveViolation(path, source, comment, line);
      if (violation !== undefined) {
        const lineNumber = source.slice(0, comment.start).split(lineBreak).length + offset;
        findings.push(`${path}:${lineNumber}: ${violation}`);
      }
    }
  }
  return findings;
}

/**
 * @param {readonly string[]} argv
 * @returns {{ help: boolean; paths: string[] }}
 */
function parseCliArgs(argv) {
  /** @type {string[]} */
  const paths = [];
  let endOfOptions = false;
  for (const arg of argv) {
    if (!endOfOptions && arg === "--") {
      endOfOptions = true;
      continue;
    }
    if (!endOfOptions && (arg === "--help" || arg === "-h")) {
      return { help: true, paths: [] };
    }
    if (!endOfOptions && arg.startsWith("-")) {
      throw new Error("Unknown option. Use --help for usage.");
    }
    paths.push(arg);
  }
  return { help: false, paths };
}

async function main() {
  const { help, paths } = parseCliArgs(process.argv.slice(2));
  if (help) {
    console.log(
      "Usage: node scripts/check-lint-directives.mjs [FILE|DIRECTORY ...]\n\nCheck actual JS/TS comments, not strings or documentation examples.\nLint exceptions must name one rule and give a specific reason inline.\nType-test @ts-expect-error directives need a description. Default scope: Git inventory.\nExamples: npm run lint:policy; node scripts/check-lint-directives.mjs src test\nExit codes: 0 clean/help, 1 forbidden directive, invalid source or scan failure.",
    );
    return;
  }
  const files = new Set(
    paths.length === 0
      ? gitSourceFiles()
      : (await Promise.all(paths.map(explicitSourceFiles))).flat(),
  );
  const results = await Promise.all(
    [...files].map(async (file) => checkSource(file, await readFile(file, "utf8"))),
  );
  const findings = results.flat();
  if (findings.length > 0) {
    console.error(findings.join("\n"));
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  main().catch((/** @type {unknown} */ error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
