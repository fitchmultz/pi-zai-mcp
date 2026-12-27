import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { chmod, mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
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

function mirrorsStructuredContent(
  item: unknown,
  text: string,
  structuredContent: unknown,
): boolean {
  // MCP servers can mirror structured data into a text block for older clients.
  if (structuredContent === undefined || !isRecord(item) || item.type !== "text") {
    return false;
  }
  if (isRecord(structuredContent) && !text.trimStart().startsWith("{")) {
    return false;
  }
  try {
    return isDeepStrictEqual(JSON.parse(text), structuredContent);
  } catch {
    return false;
  }
}

export function summarizeMcpResult(result: unknown): string {
  if (!isRecord(result)) {
    return stringValue(result);
  }
  const parts: string[] = [];
  if (result.isError === true) {
    parts.push("[MCP tool reported an error]");
  }
  const structuredContent = result.structuredContent;
  let hasStructuredText = false;
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      const text = summarizeContentItem(item);
      parts.push(text);
      hasStructuredText ||= mirrorsStructuredContent(item, text, structuredContent);
    }
  }
  if (structuredContent !== undefined && !hasStructuredText) {
    parts.push(`Structured content:\n${JSON.stringify(structuredContent, null, 2)}`);
  }
  return parts.length > 0 ? parts.join("\n\n") : JSON.stringify(result, null, 2);
}

export async function truncateForTool(
  text: string,
  {
    platform = process.platform,
    signal,
  }: Readonly<{
    platform?: NodeJS.Platform;
    signal?: AbortSignal | undefined;
  }> = {},
): Promise<{ content: string; details: { truncated: boolean; file?: string } }> {
  signal?.throwIfAborted();
  const truncation = truncateHead(text, {
    maxLines: DEFAULT_MAX_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  });
  if (!truncation.truncated) {
    return { content: truncation.content, details: { truncated: false } };
  }
  const needsBytePreview =
    truncation.firstLineExceedsLimit || (truncation.content.length === 0 && text.length > 0);
  const preview = needsBytePreview
    ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(
        Buffer.from(text).subarray(0, DEFAULT_MAX_BYTES),
        { stream: true },
      )
    : truncation.content;
  const counts = needsBytePreview
    ? `byte preview (${formatSize(Buffer.byteLength(preview))} of ${formatSize(truncation.totalBytes)})`
    : `${truncation.outputLines} of ${truncation.totalLines} lines (${formatSize(truncation.outputBytes)} of ${formatSize(truncation.totalBytes)})`;
  const notice = `\n\n[Z.ai MCP output truncated: ${counts}.`;
  if (platform === "win32") {
    // Node on Windows does not enforce 0700/0600 modes on disk spills; return the bounded preview directly.
    return {
      content: `${preview}${notice} Full output is not saved to disk on Windows.]`,
      details: { truncated: true },
    };
  }
  const file = await saveOutput(text, signal);
  return {
    content: `${preview}${notice} Full output saved to: ${file}]`,
    details: { truncated: true, file },
  };
}

async function saveOutput(text: string, signal: AbortSignal | undefined): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-zai-mcp-"));
  const file = join(dir, "output.txt");
  try {
    await chmod(dir, 0o700);
    signal?.throwIfAborted();
    const handle = await open(file, "wx", 0o600);
    try {
      await handle.chmod(0o600);
      await handle.writeFile(text, { encoding: "utf8", signal });
    } finally {
      await handle.close();
    }
    signal?.throwIfAborted();
    return file;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function boundError(
  error: unknown,
  redact?: (text: string) => string,
  signal?: AbortSignal,
): Promise<Error> {
  const text = error instanceof Error ? error.message : stringValue(error);
  const bounded = await truncateForTool(redact?.(text) ?? text, { signal });
  // Do not expose SDK stacks, causes, or arbitrary error data alongside the sanitized message.
  return new Error(bounded.content);
}
