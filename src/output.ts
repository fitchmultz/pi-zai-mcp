import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isRecord, stringValue } from "./tools.ts";

function unwrapJsonString(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('"')) {
    return text;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === "string" ? unwrapJsonString(parsed) : text;
  } catch {
    return text;
  }
}

function summarizeResource(resource: Readonly<Record<string, unknown>>): string {
  const label = `[Resource: ${stringValue(resource.uri, "unknown")}]`;
  return typeof resource.text === "string" ? `${label}\n${unwrapJsonString(resource.text)}` : label;
}

function summarizeContentItem(value: unknown): string {
  if (!isRecord(value)) {
    return stringValue(value);
  }
  switch (value.type) {
    case "text":
      if (typeof value.text === "string") {
        return unwrapJsonString(value.text);
      }
      break;
    case "image":
      if (typeof value.mimeType === "string") {
        return `[Image result: ${value.mimeType}, ${typeof value.data === "string" ? value.data.length : 0} base64 chars]`;
      }
      break;
    case "resource":
      if (isRecord(value.resource)) {
        return summarizeResource(value.resource);
      }
      break;
    case "resource_link":
      return `[Resource link: ${stringValue(value.name ?? value.uri, "unknown")}] ${stringValue(value.uri)}`;
    default:
      break;
  }
  return JSON.stringify(value, null, 2);
}

export function summarizeMcpResult(result: unknown): string {
  if (!isRecord(result)) {
    return stringValue(result);
  }
  const parts: string[] = [];
  if (result.isError === true) {
    parts.push("[MCP tool reported an error]");
  }
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      parts.push(summarizeContentItem(item));
    }
  }
  if (result.structuredContent !== undefined) {
    parts.push(`Structured content:\n${JSON.stringify(result.structuredContent, null, 2)}`);
  }
  return parts.length > 0 ? parts.join("\n\n") : JSON.stringify(result, null, 2);
}

async function secureWindowsSpillDir(dir: string): Promise<void> {
  const systemRoot = process.env.SystemRoot;
  if (systemRoot === undefined || !isAbsolute(systemRoot)) {
    throw new Error("Cannot locate Windows system tools.");
  }
  // The directory is new: remove inherited access and grant only its owner full control.
  await new Promise<void>((resolve, reject) => {
    execFile(
      join(systemRoot, "System32", "icacls.exe"),
      [dir, "/inheritance:r", "/grant:r", "*S-1-3-4:(OI)(CI)F", "/L"],
      { windowsHide: true },
      (error) => {
        if (error !== null) {
          reject(new Error("Could not secure the Windows spill directory.", { cause: error }));
        } else {
          resolve();
        }
      },
    );
  });
}

export async function truncateForTool(
  text: string,
  {
    platform = process.platform,
    secureWindowsDir = secureWindowsSpillDir,
  }: Readonly<{
    platform?: NodeJS.Platform;
    secureWindowsDir?: (dir: string) => Promise<void>;
  }> = {},
): Promise<{ content: string; details: { truncated: boolean; file?: string } }> {
  const truncation = truncateHead(text, {
    maxLines: DEFAULT_MAX_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  });
  if (!truncation.truncated) {
    return { content: truncation.content, details: { truncated: false } };
  }
  const dir = await mkdtemp(join(tmpdir(), "pi-zai-mcp-"));
  if (platform === "win32") {
    try {
      await secureWindowsDir(dir);
    } catch {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      return {
        content:
          truncation.content +
          "\n\n[Z.ai MCP output truncated. Full output was not saved because a private directory could not be secured.]",
        details: { truncated: true },
      };
    }
  } else {
    await chmod(dir, 0o700);
  }
  const file = join(dir, "output.txt");
  await writeFile(file, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
  const notice = `\n\n[Z.ai MCP output truncated: ${truncation.outputLines} of ${truncation.totalLines} lines (${formatSize(truncation.outputBytes)} of ${formatSize(truncation.totalBytes)}). Full output saved to: ${file}]`;
  return { content: truncation.content + notice, details: { truncated: true, file } };
}

export async function boundError(error: unknown): Promise<Error> {
  const text = error instanceof Error ? error.message : stringValue(error);
  const bounded = await truncateForTool(text);
  return error instanceof Error && !bounded.details.truncated ? error : new Error(bounded.content);
}
