#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseSync, Visitor } from "oxc-parser";
import { sourceExtension } from "./maintained-files.mjs";

const REQUIRED_ROOT_FILES = ["package.json", "README.md", "LICENSE", "CHANGELOG.md"];
const ALLOWED_ROOT_FILES = new Set(REQUIRED_ROOT_FILES);
const ALLOWED_DIR_PREFIXES = ["extensions/", "src/"];
const DECLARATION_FILE_RE = /\.d\.[cm]?ts$/iu;

/**
 * @param {unknown} value
 * @returns {value is Readonly<Record<string, unknown>>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {string} rawPath
 * @returns {string}
 */
function normalizePackPath(rawPath) {
  return rawPath.replaceAll("\\", "/").replace(/^\.\//u, "");
}

/**
 * @param {string} packedPath
 * @returns {boolean}
 */
function isAllowedPackedPath(packedPath) {
  if (packedPath.length === 0) {
    return false;
  }
  const segments = packedPath.split("/");
  if (
    segments.some(
      (segment) =>
        segment.length === 0 || segment.startsWith(".") || segment.toLowerCase() === "node_modules",
    )
  ) {
    return false;
  }
  if (ALLOWED_ROOT_FILES.has(packedPath)) {
    return true;
  }
  return ALLOWED_DIR_PREFIXES.some((prefix) => packedPath.startsWith(prefix));
}

/**
 * @param {readonly string[]} filePaths
 * @param {readonly string[]} requiredExtensions
 * @returns {string[]}
 */
export function validatePackedFiles(filePaths, requiredExtensions) {
  /** @type {string[]} */
  const errors = [];
  const normalizedPaths = filePaths.map(normalizePackPath);
  const pathSet = new Set(normalizedPaths);

  for (const required of REQUIRED_ROOT_FILES) {
    if (!pathSet.has(required)) {
      errors.push(`Packed tarball is missing required file "${required}".`);
    }
  }
  for (const ext of requiredExtensions) {
    const normalizedExt = normalizePackPath(ext);
    if (!pathSet.has(normalizedExt)) {
      errors.push(`Packed tarball is missing declared pi.extensions entry "${normalizedExt}".`);
    }
  }
  for (const packedPath of normalizedPaths) {
    if (DECLARATION_FILE_RE.test(packedPath)) {
      errors.push(`Packed tarball must not contain handwritten declaration file "${packedPath}".`);
    } else if (!isAllowedPackedPath(packedPath)) {
      errors.push(`Packed tarball contains disallowed path "${packedPath}".`);
    }
  }

  return errors;
}

/**
 * @param {import("oxc-parser").Expression | undefined} node
 * @returns {string | undefined}
 */
function extractStaticString(node) {
  if (node === undefined) {
    return undefined;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (
    node.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    const cooked = node.quasis[0]?.value.cooked;
    return typeof cooked === "string" ? cooked : undefined;
  }
  return undefined;
}

/**
 * @param {import("oxc-parser").Expression | import("oxc-parser").Super} node
 * @returns {boolean}
 */
function isCreateRequireCall(node) {
  if (node.type !== "CallExpression") {
    return false;
  }
  if (node.callee.type === "Identifier" && node.callee.name === "createRequire") {
    return true;
  }
  return (
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "createRequire"
  );
}

/**
 * @param {import("oxc-parser").Program} program
 * @returns {Set<string>}
 */
function collectRequireIdentifiers(program) {
  /** @type {Set<string>} */
  const names = new Set(["require"]);
  const visitor = new Visitor({
    VariableDeclarator(node) {
      if (node.id.type === "Identifier" && node.init !== null && isCreateRequireCall(node.init)) {
        names.add(node.id.name);
      }
    },
  });
  visitor.visit(program);
  return names;
}

/**
 * @param {import("oxc-parser").CallExpression} node
 * @param {ReadonlySet<string>} requireNames
 * @returns {"require" | "require.resolve" | undefined}
 */
function classifyRequireCall(node, requireNames) {
  if (node.callee.type === "Identifier" && requireNames.has(node.callee.name)) {
    return "require";
  }
  if (isCreateRequireCall(node.callee)) {
    return "require";
  }
  if (
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "resolve" &&
    ((node.callee.object.type === "Identifier" && requireNames.has(node.callee.object.name)) ||
      isCreateRequireCall(node.callee.object))
  ) {
    return "require.resolve";
  }
  return undefined;
}

/**
 * @param {string} specifier
 * @returns {boolean}
 */
function isRelativeSpecifier(specifier) {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  );
}

/**
 * @param {string} specifier
 * @returns {string}
 */
function packageNameFromSpecifier(specifier) {
  if (specifier.startsWith("@")) {
    const [scope, name] = specifier.split("/");
    return scope !== undefined && name !== undefined ? `${scope}/${name}` : specifier;
  }
  const slashIndex = specifier.indexOf("/");
  return slashIndex === -1 ? specifier : specifier.slice(0, slashIndex);
}

/**
 * @param {string} filePath
 * @param {string} source
 * @param {ReadonlySet<string>} allowedPackages
 * @returns {string[]}
 */
export function validateShippedImports(filePath, source, allowedPackages) {
  const parsed = parseSync(filePath, source);
  if (parsed.errors.length > 0) {
    return [
      `${filePath}: Cannot inspect imports in invalid source: ${parsed.errors.map((error) => error.message).join("; ")}`,
    ];
  }

  /** @type {Set<string>} */
  const specifiers = new Set();
  for (const entry of parsed.module.staticImports) {
    specifiers.add(entry.moduleRequest.value);
  }
  for (const exportDecl of parsed.module.staticExports) {
    for (const entry of exportDecl.entries) {
      if (entry.moduleRequest !== null) {
        specifiers.add(entry.moduleRequest.value);
      }
    }
  }

  /** @type {string[]} */
  const errors = [];
  const requireNames = collectRequireIdentifiers(parsed.program);
  const visitor = new Visitor({
    ImportExpression(node) {
      const specifier = extractStaticString(node.source);
      if (specifier === undefined) {
        errors.push(`${filePath}: Disallowed non-static dynamic import() specifier.`);
      } else {
        specifiers.add(specifier);
      }
    },
    TSImportType(node) {
      specifiers.add(node.source.value);
    },
    CallExpression(node) {
      const requireKind = classifyRequireCall(node, requireNames);
      if (requireKind === undefined) {
        return;
      }
      const firstArg = node.arguments[0];
      const specifier =
        firstArg !== undefined && firstArg.type !== "SpreadElement"
          ? extractStaticString(firstArg)
          : undefined;
      if (specifier === undefined) {
        errors.push(`${filePath}: Disallowed non-static ${requireKind}() specifier.`);
      } else {
        specifiers.add(specifier);
      }
    },
  });
  visitor.visit(parsed.program);

  for (const specifier of specifiers) {
    if (isRelativeSpecifier(specifier) || specifier.startsWith("node:")) {
      continue;
    }
    const pkg = packageNameFromSpecifier(specifier);
    if (!allowedPackages.has(pkg)) {
      errors.push(
        `${filePath}: Disallowed shipped import "${specifier}" (package "${pkg}" is not in dependencies or peerDependencies).`,
      );
    }
  }
  return errors;
}

/**
 * @param {unknown} parsed
 * @returns {{ filename: string; files: string[] }}
 */
export function parsePackJsonOutput(parsed) {
  /** @type {unknown[]} */
  let entries;
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else if (isRecord(parsed)) {
    entries = Object.values(parsed);
  } else {
    throw new Error("Unexpected npm pack --json output: expected an array or object.");
  }

  if (entries.length !== 1) {
    throw new Error(`Expected exactly 1 packed tarball, got ${String(entries.length)}.`);
  }
  const entry = entries[0];
  if (!isRecord(entry)) {
    throw new Error("Unexpected npm pack entry: expected an object.");
  }
  const filename = entry["filename"];
  if (typeof filename !== "string" || filename.trim().length === 0) {
    throw new Error("npm pack output is missing a valid tarball filename.");
  }
  const rawFiles = entry["files"];
  if (!Array.isArray(rawFiles)) {
    throw new Error("npm pack output is missing the files array.");
  }
  /** @type {string[]} */
  const files = [];
  for (const item of rawFiles) {
    if (!isRecord(item) || typeof item["path"] !== "string") {
      throw new Error("npm pack files entry is missing a string path.");
    }
    files.push(item["path"]);
  }
  return { filename, files };
}

/**
 * @param {string} manifestPath
 * @returns {Readonly<Record<string, unknown>>}
 */
function readManifestObject(manifestPath) {
  /** @type {unknown} */
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!isRecord(parsed)) {
    throw new Error(`${manifestPath} must be a JSON object.`);
  }
  return parsed;
}

/**
 * @param {string} repoRoot
 * @returns {string[]}
 */
function readDeclaredExtensions(repoRoot) {
  const parsed = readManifestObject(path.join(repoRoot, "package.json"));
  const piField = parsed["pi"];
  if (!isRecord(piField) || !Array.isArray(piField["extensions"])) {
    throw new Error("package.json#pi.extensions must be an array.");
  }
  /** @type {string[]} */
  const extensions = [];
  for (const item of piField["extensions"]) {
    if (typeof item !== "string" || item.trim().length === 0) {
      throw new Error("package.json#pi.extensions entries must be non-empty strings.");
    }
    extensions.push(normalizePackPath(item));
  }
  if (extensions.length === 0) {
    throw new Error("package.json#pi.extensions must not be empty.");
  }
  return extensions;
}

/**
 * @param {string} unpackedRoot
 * @returns {Set<string>}
 */
function readAllowedShippedPackages(unpackedRoot) {
  const parsed = readManifestObject(path.join(unpackedRoot, "package.json"));
  /** @type {Set<string>} */
  const allowed = new Set();
  for (const field of ["dependencies", "peerDependencies"]) {
    const deps = parsed[field];
    if (isRecord(deps)) {
      for (const pkg of Object.keys(deps)) {
        allowed.add(pkg);
      }
    }
  }
  return allowed;
}

/**
 * @param {string} command
 * @param {readonly string[]} args
 * @param {string} cwd
 * @param {boolean} [useShell=false]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function runChecked(command, args, cwd, useShell = false, env = process.env) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    shell: useShell,
  });
  if (result.error !== undefined) {
    throw new Error(`Failed to execute ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = result.stderr.trim();
    const stdout = result.stdout.trim();
    const detail = stderr.length > 0 ? stderr : stdout;
    throw new Error(
      `${command} ${args.join(" ")} exited ${String(result.status)}${detail.length > 0 ? `:\n${detail}` : ""}`,
    );
  }
  return result.stdout;
}

/**
 * @param {readonly string[]} args
 * @param {string} cwd
 * @returns {string}
 */
function runNpmChecked(args, cwd) {
  const npmExecPath = process.env["npm_execpath"];
  if (typeof npmExecPath === "string" && npmExecPath.length > 0) {
    return runChecked(process.execPath, [npmExecPath, ...args], cwd);
  }
  return runChecked("npm", args, cwd, process.platform === "win32");
}

/**
 * @param {string} repoRoot
 * @param {string} unpackedRoot
 * @param {readonly string[]} extensions
 */
function verifyUnpackedEntrypoints(repoRoot, unpackedRoot, extensions) {
  for (const ext of extensions) {
    const unpackedPath = path.join(unpackedRoot, ext);
    if (!existsSync(unpackedPath)) {
      throw new Error(`Unpacked tarball is missing extension entrypoint "${ext}".`);
    }
    const repoBytes = readFileSync(path.join(repoRoot, ext));
    const unpackedBytes = readFileSync(unpackedPath);
    if (Buffer.compare(repoBytes, unpackedBytes) !== 0) {
      throw new Error(`Unpacked extension entrypoint "${ext}" does not match repository source.`);
    }
  }
}

/**
 * @param {string} unpackedRoot
 * @param {readonly string[]} packedFiles
 */
function verifyUnpackedImports(unpackedRoot, packedFiles) {
  const allowedPackages = readAllowedShippedPackages(unpackedRoot);
  /** @type {string[]} */
  const errors = [];
  for (const rawFile of packedFiles) {
    const normalized = normalizePackPath(rawFile);
    if (!sourceExtension.test(normalized)) {
      continue;
    }
    const fullPath = path.join(unpackedRoot, normalized);
    const source = readFileSync(fullPath, "utf8");
    errors.push(...validateShippedImports(normalized, source, allowedPackages));
  }
  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }
}

/**
 * @param {string} repoRoot
 * @returns {string[]}
 */
function readConsumerInstallSpecs(repoRoot) {
  const manifest = readManifestObject(path.join(repoRoot, "package.json"));
  const peerDeps = manifest["peerDependencies"];
  const devDeps = manifest["devDependencies"];
  if (!isRecord(peerDeps)) {
    throw new Error("package.json#peerDependencies must be an object.");
  }
  if (!isRecord(devDeps)) {
    throw new Error("package.json#devDependencies must be an object.");
  }
  const requiredPackages = new Set([...Object.keys(peerDeps), "@types/node"]);
  /** @type {string[]} */
  const specs = [];
  for (const pkg of requiredPackages) {
    const rawVersion = devDeps[pkg];
    if (typeof rawVersion !== "string" || rawVersion.trim().length === 0) {
      throw new Error(
        `package.json#devDependencies must declare a version for consumer package "${pkg}".`,
      );
    }
    specs.push(`${pkg}@${rawVersion.trim()}`);
  }
  return specs;
}

/**
 * @param {string} repoRoot
 * @returns {Readonly<Record<string, unknown>>}
 */
function readRootCompilerOptions(repoRoot) {
  const tsconfigPath = path.join(repoRoot, "tsconfig.json");
  const parsed = readManifestObject(tsconfigPath);
  const compilerOptions = parsed["compilerOptions"];
  if (!isRecord(compilerOptions)) {
    throw new Error(`${tsconfigPath} must define a compilerOptions object.`);
  }
  return compilerOptions;
}

/**
 * @param {string} consumerDir
 * @param {string} tarballPath
 * @param {readonly string[]} installSpecs
 */
function installPackedConsumer(consumerDir, tarballPath, installSpecs) {
  const consumerManifest = {
    name: "pi-zai-mcp-packed-consumer",
    private: true,
    type: "module",
  };
  writeFileSync(
    path.join(consumerDir, "package.json"),
    `${JSON.stringify(consumerManifest, null, 2)}\n`,
    "utf8",
  );
  runNpmChecked(
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--prefer-offline",
      tarballPath,
      ...installSpecs,
    ],
    consumerDir,
  );
}

/**
 * @param {string} repoRoot
 * @param {string} consumerDir
 * @param {string} unpackedRoot
 * @param {readonly string[]} packedFiles
 */
function verifyConsumerTypecheck(repoRoot, consumerDir, unpackedRoot, packedFiles) {
  const tscScript = path.join(repoRoot, "node_modules", "typescript", "bin", "tsc");
  if (!existsSync(tscScript)) {
    throw new Error(`TypeScript compiler not found at ${tscScript}; install dependencies first.`);
  }
  const relativePackage = path.relative(consumerDir, unpackedRoot).replaceAll("\\", "/");
  const sourceFiles = packedFiles
    .map(normalizePackPath)
    .filter((packedPath) => sourceExtension.test(packedPath))
    .map((packedPath) => `${relativePackage}/${packedPath}`);
  if (sourceFiles.length === 0) {
    throw new Error("Packed tarball contains zero shipped JavaScript or TypeScript source files.");
  }
  const rootCompilerOptions = readRootCompilerOptions(repoRoot);
  const tsconfigPath = path.join(consumerDir, "tsconfig.json");
  const tsconfig = {
    compilerOptions: {
      ...rootCompilerOptions,
      noEmit: true,
    },
    files: sourceFiles,
  };
  writeFileSync(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`, "utf8");
  runChecked(process.execPath, [tscScript, "--noEmit", "-p", tsconfigPath], consumerDir);
}

/**
 * @param {string} repoRoot
 */
export function verifyPackedConsumer(repoRoot) {
  const extensions = readDeclaredExtensions(repoRoot);
  const installSpecs = readConsumerInstallSpecs(repoRoot);
  using temp = mkdtempDisposableSync(path.join(os.tmpdir(), "pi-zai-mcp-pack-check-"));
  const packDir = path.join(temp.path, "pack");
  const consumerDir = path.join(temp.path, "consumer");
  mkdirSync(packDir, { recursive: true });
  mkdirSync(consumerDir, { recursive: true });

  const packStdout = runNpmChecked(
    ["pack", "--ignore-scripts", "--json", "--pack-destination", packDir],
    repoRoot,
  );
  /** @type {unknown} */
  const parsedPack = JSON.parse(packStdout);
  const { filename, files } = parsePackJsonOutput(parsedPack);
  const packErrors = validatePackedFiles(files, extensions);
  if (packErrors.length > 0) {
    throw new Error(packErrors.join("\n"));
  }

  const tarballPath = path.join(packDir, filename);
  if (!existsSync(tarballPath)) {
    throw new Error(`Expected packed tarball at ${tarballPath}.`);
  }
  installPackedConsumer(consumerDir, tarballPath, installSpecs);
  const unpackedRoot = path.join(consumerDir, "node_modules", "pi-zai-mcp");
  verifyUnpackedEntrypoints(repoRoot, unpackedRoot, extensions);
  verifyUnpackedImports(unpackedRoot, files);
  verifyConsumerTypecheck(repoRoot, consumerDir, unpackedRoot, files);
  const probe = path.join(consumerDir, "load-packed-extension.mjs");
  copyFileSync(new URL("./load-packed-extension.mjs", import.meta.url), probe);
  runChecked(process.execPath, [probe], consumerDir, false, {
    PATH: process.env["PATH"],
    HOME: consumerDir,
    PI_CODING_AGENT_DIR: path.join(consumerDir, "agent"),
    PI_OFFLINE: "1",
  });
}

/**
 * @param {readonly string[]} argv
 * @returns {number}
 */
function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stderr.write(
      "Usage: check-packed-consumer.mjs\n\n" +
        "Pack pi-zai-mcp into a disposable directory, validate strict tarball allowlist,\n" +
        "install the tarball and declared host peer versions into a clean consumer directory,\n" +
        "verify entrypoint bytes and shipped imports, and typecheck all packed source files.\n",
    );
    return 0;
  }
  if (argv.length > 0) {
    process.stderr.write(`Unexpected arguments: ${argv.join(" ")}\n`);
    return 1;
  }
  verifyPackedConsumer(process.cwd());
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
