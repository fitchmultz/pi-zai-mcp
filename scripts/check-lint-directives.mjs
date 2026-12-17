import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { parseSync } from "oxc-parser";

const sourceExtension = /\.(?:[cm]?[jt]sx?)$/;
const lintDirective = /^(?:oxlint|eslint)-(?:disable|enable)\b|^(?:oxlint|eslint)\s+\S/;
const lineBreak = /\r\n|[\r\n\u2028\u2029]/;
const typeDirective = /^@ts-(?:ignore|nocheck|expect-error)/i;
const approvedDisable =
  /^oxlint-disable-next-line\s+([a-z0-9-]+(?:\/[a-z0-9-]+)?)\s+--\s+(QX-[A-Z0-9-]+):\s+(.+)$/;
const approvedDirectives = ["client.onclose = resolve;", "connection.client.onclose = () => {"].map(
  (target) => ({
    id: "QX-001",
    rule: "unicorn/prefer-add-event-listener",
    file: "src/connections.ts",
    target,
  }),
);
/** @typedef {typeof approvedDirectives[number]} ApprovedSite */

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
  return value.split(lineBreak).map((line) => line.trim().replace(/^[*/]+\s*/, ""));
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
    /\.(?:test|spec)-d\.[cm]?ts$/.test(path) &&
    /^@ts-expect-error(?:\s|:|$)/.test(directive) &&
    description.trim().length >= 10
  ) {
    return;
  }
  return "Compiler suppressions require a described @ts-expect-error in a dedicated *.test-d or *.spec-d type test.";
}

/** @param {string} path @param {string} directive @param {string | undefined} target @returns {string | ApprovedSite | undefined} */
function inspectDirective(path, directive, target) {
  if (typeDirective.test(directive)) {
    return typeViolation(path, directive);
  }
  if (!lintDirective.test(directive)) {
    return;
  }
  const [, rule, id, reason] = approvedDisable.exec(directive) ?? [];
  const file = relative(process.cwd(), resolve(path)).replaceAll("\\", "/");
  const site = approvedDirectives.find(
    (entry) =>
      entry.id === id && entry.rule === rule && entry.file === file && entry.target === target,
  );
  if (site && reason !== undefined && usefulReason(reason)) {
    return site;
  }
  return "Lint directives must name one approved rule and cite a recorded quality exception: -- QX-ID: specific reason.";
}

/** @param {string} path @param {string} source @returns {{findings: string[]; sites: Set<ApprovedSite>}} */
export function checkSource(path, source) {
  const parsed = parseSync(path, source);
  if (parsed.errors.length > 0) {
    throw new Error(
      `${path}: Cannot inspect directives in invalid source: ${parsed.errors.map((error) => error.message).join("; ")}`,
    );
  }
  /** @type {string[]} */
  const findings = [];
  /** @type {Set<ApprovedSite>} */
  const sites = new Set();
  const lines = source.split(lineBreak);
  for (const comment of parsed.comments) {
    const line = source.slice(0, comment.start).split(lineBreak).length;
    for (const [offset, directive] of commentLines(comment.value).entries()) {
      const result =
        lineBreak.test(comment.value) && lintDirective.test(directive)
          ? "Lint directives must use a single-line comment; continuation lines can hide extra rules."
          : inspectDirective(path, directive, lines[line]?.trim());
      if (result === undefined) {
        continue;
      }
      if (typeof result === "string") {
        findings.push(`${path}:${line + offset}: ${result}`);
      } else if (sites.has(result)) {
        findings.push(`${path}:${line}: Duplicate ${result.id} directive for ${result.target}`);
      } else {
        sites.add(result);
      }
    }
  }
  return { findings, sites };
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
  const results = await Promise.all(
    [...files].map(async (file) => checkSource(file, await readFile(file, "utf8"))),
  );
  const findings = results.flatMap((result) => result.findings);
  if (paths.length === 0) {
    for (const site of approvedDirectives) {
      if (!results.some((result) => result.sites.has(site))) {
        findings.push(`${site.file}: Stale ${site.id} approval for ${site.target}`);
      }
    }
  }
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
