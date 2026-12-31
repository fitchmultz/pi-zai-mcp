import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";

export const sourceExtension = /\.[cm]?[jt]sx?$/iu;

/** @param {string} [cwd] @returns {string[]} */
export function listMaintainedFiles(cwd = process.cwd()) {
  return execFileSync(
    "git",
    ["ls-files", "-z", "--deduplicate", "--cached", "--others", "--exclude-standard"],
    { cwd, encoding: "utf8" },
  )
    .split("\0")
    .filter(
      (path) =>
        path !== "" && lstatSync(join(cwd, path), { throwIfNoEntry: false })?.isFile() === true,
    );
}
