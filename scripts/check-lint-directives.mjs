import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";

const sourceExtension = /\.(?:[cm]?[jt]sx?)$/;
const lintDirective = /^(?:oxlint|eslint)-(?:disable|enable)\b|^(?:oxlint|eslint)\s+\S/;
const typeDirective = /^@ts-(?:ignore|nocheck|expect-error)/;
const approvedDisable =
  /^oxlint-disable-next-line\s+([a-z0-9-]+(?:\/[a-z0-9-]+)?)\s+--\s+(QX-[A-Z0-9-]+):\s+(.+)$/;
/** @type {readonly Readonly<{id: string; rule: string; file: string}>[]} */
const approvedDirectives = [
  {
    id: "QX-001",
    rule: "unicorn/prefer-add-event-listener",
    file: "src/connections.ts",
  },
];

/** @param {string} path @returns {Promise<string[]>} */
async function sourceFiles(path) {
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
      return entry.isDirectory() || sourceExtension.test(entry.name) ? sourceFiles(child) : [];
    }),
  );
  return children.flat();
}

/** @param {string} value @returns {string[]} */
function commentLines(value) {
  return value.split(/\r?\n/).map((line) =>
    line
      .trim()
      .replace(/^\*\s?/, "")
      .trim(),
  );
}

/** @param {string} reason @returns {boolean} */
function usefulReason(reason) {
  const text = reason.trim();
  return (
    text.replace(/\s/g, "").length >= 10 &&
    !/^(?:intentionally (?:disabled|empty)|lint (?:exception|suppression)|needed (?:for|to)|ignore (?:this|the) (?:error|rule))[.!]?$/i.test(
      text,
    ) &&
    !lintDirective.test(text) &&
    !typeDirective.test(text)
  );
}

/** @param {string} path @param {string} directive @returns {string | undefined} */
function typeViolation(path, directive) {
  const description = directive.replace(/^@ts-expect-error\b\s*:?\s*/, "");
  if (
    /\.test-d\.[cm]?ts$/.test(path) &&
    /^@ts-expect-error(?:\s|:|$)/.test(directive) &&
    description.trim().length >= 10
  ) {
    return;
  }
  return "Compiler suppressions require a described @ts-expect-error in a dedicated *.test-d.{ts,mts,cts} type test.";
}

/** @param {string} path @param {string} rule @param {string} id @returns {boolean} */
function approvedSite(path, rule, id) {
  const normalizedPath = relative(process.cwd(), resolve(path)).replaceAll("\\", "/");
  return approvedDirectives.some(
    (entry) => entry.id === id && entry.rule === rule && entry.file === normalizedPath,
  );
}

/** @param {string} path @param {string} directive @returns {string | undefined} */
function violation(path, directive) {
  if (typeDirective.test(directive)) {
    return typeViolation(path, directive);
  }
  if (!lintDirective.test(directive)) {
    return;
  }
  const [, rule, id, reason] = approvedDisable.exec(directive) ?? [];
  if (
    rule !== undefined &&
    id !== undefined &&
    reason !== undefined &&
    usefulReason(reason) &&
    approvedSite(path, rule, id)
  ) {
    return;
  }
  return "Lint directives must name one approved rule and cite a recorded quality exception: -- QX-ID: specific reason.";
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
    const line = source.slice(0, comment.start).split("\n").length;
    for (const [offset, directive] of commentLines(comment.value).entries()) {
      const problem =
        /[\r\n]/.test(comment.value) && lintDirective.test(directive)
          ? "Lint directives must use a single-line comment; continuation lines can hide extra rules."
          : violation(path, directive);
      if (problem !== undefined) {
        findings.push(`${path}:${line + offset}: ${problem}`);
      }
    }
  }
  return findings;
}

/** @param {string} path @returns {Promise<string[]>} */
async function checkFile(path) {
  const source = await readFile(path, "utf8");
  return checkSource(path, source);
}

async function main() {
  const paths = process.argv.slice(2);
  if (paths.includes("--help") || paths.includes("-h")) {
    console.log(
      "Usage: node scripts/check-lint-directives.mjs [FILE|DIRECTORY ...]\n\nCheck actual JS/TS comments, not strings or documentation examples.\nSingle-site lint exceptions need an inline QX identifier and reason.\nType-test @ts-expect-error directives need a description. Default scope: repository.\nExamples: npm run lint:policy; node scripts/check-lint-directives.mjs src test\nExit codes: 0 clean/help, 1 forbidden directive, invalid source or scan failure.",
    );
    return;
  }
  if (paths.some((path) => path.startsWith("-"))) {
    throw new Error("Unknown option. Use --help for usage.");
  }
  const files = new Set(
    (await Promise.all((paths.length > 0 ? paths : ["."]).map(sourceFiles))).flat(),
  );
  const findings = (await Promise.all([...files].map(checkFile))).flat();
  if (findings.length > 0) {
    console.error(findings.join("\n"));
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((/** @type {unknown} */ error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
