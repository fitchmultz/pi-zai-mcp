import type { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { isRecord } from "./tools.ts";
import { GLM_VISION_DEFAULT_MODELS } from "./vision-models.mjs";

const VISION_MCP_PACKAGE = "@z_ai/mcp-server";
const VISION_MCP_BIN = "zai-mcp-server";
const GLOBAL_VISION_MODES = new Set(["Z_AI", "ZAI", "Z"]);
const CHINA_VISION_MODES = new Set(["ZHIPU_AI", "ZHIPUAI", "ZHIPU", "BIGMODEL"]);
const require = createRequire(import.meta.url);

export type ServerId = "search" | "reader" | "zread" | "vision";
type HttpServerId = Exclude<ServerId, "vision">;
export type ZaiPlatform = "ZAI" | "ZHIPU";

export function visionCompletionsUrl(
  env: Readonly<Record<string, string>>,
  platform: ZaiPlatform,
): string {
  let mode: string = platform;
  const zaiMode = env["Z_AI_MODE"];
  if (zaiMode !== undefined && zaiMode !== "") {
    mode = zaiMode;
  }
  const platformMode = env["PLATFORM_MODE"];
  if (platformMode !== undefined && platformMode !== "") {
    mode = platformMode;
  }
  let baseUrl = env["Z_AI_BASE_URL"];
  if (baseUrl === undefined || baseUrl === "") {
    baseUrl = "https://open.bigmodel.cn/api/paas/v4/";
  }
  if (GLOBAL_VISION_MODES.has(mode)) {
    baseUrl = "https://api.z.ai/api/paas/v4/";
  } else if (CHINA_VISION_MODES.has(mode)) {
    baseUrl = "https://open.bigmodel.cn/api/paas/v4/";
  }
  return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
}

export const ALL_SERVER_IDS = [
  "search",
  "reader",
  "zread",
  "vision",
] as const satisfies readonly ServerId[];

type HttpServerConfig = Readonly<{
  id: HttpServerId;
  label: string;
  kind: "http";
}>;

type StdioServerConfig = Readonly<{
  id: "vision";
  label: string;
  kind: "stdio";
  command: string;
  args: string[];
  env: Readonly<Record<string, string>>;
}>;

type ServerConfig = HttpServerConfig | StdioServerConfig;

export type Connection = Readonly<{
  client: Client;
  transport: StreamableHTTPClientTransport | StdioClientTransport;
  shouldDisconnect: (error: unknown, sessionId: string | undefined) => boolean;
  close: (terminateTimeoutMs?: number) => Promise<void>;
}>;

export type ManagedServer = ServerConfig & {
  readonly callOrder: { next: bigint; latest: bigint };
  connection?: Connection | undefined;
  connectionStatus?: "connecting" | "connected" | "disconnected" | "failed";
  connectPromise?: Promise<Client> | undefined;
  disconnectPromise?: Promise<void> | undefined;
  callQueue?: Promise<void> | undefined;
  lastError?: string | undefined;
  redact?: (text: string) => string;
  closed?: boolean;
  controller?: AbortController;
  closePromise?: Promise<void>;
};

function visionEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  // The SDK supplies safe platform variables; only forward vendor-owned settings.
  for (const key of [
    "Z_AI_MODE",
    "PLATFORM_MODE",
    "Z_AI_BASE_URL",
    "Z_AI_VISION_MODEL",
    "Z_AI_VISION_MODEL_TEMPERATURE",
    "Z_AI_VISION_MODEL_TOP_P",
    "Z_AI_VISION_MODEL_MAX_TOKENS",
    "Z_AI_TIMEOUT",
    "Z_AI_RETRY_COUNT",
    "SERVER_NAME",
    "SERVER_VERSION",
    "ZAI_MCP_LOG_PATH",
  ]) {
    const value = process.env[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  const baseUrl = env["Z_AI_BASE_URL"];
  if (baseUrl !== undefined && baseUrl.length > 0) {
    env["Z_AI_BASE_URL"] = `${baseUrl.replace(/\/+$/, "")}/`;
  }
  const model = env["Z_AI_VISION_MODEL"] ?? "";
  return {
    ...env,
    ...visionModelSettings(model, process.env["Z_AI_VISION_REASONING_EFFORT"]),
  };
}

function visionModelSettings(model: string, effort: string | undefined): Record<string, string> {
  if (model !== "" && !GLM_VISION_DEFAULT_MODELS.has(model)) {
    return {};
  }
  if (effort !== undefined && effort !== "low" && effort !== "high" && effort !== "max") {
    throw new Error("Z_AI_VISION_REASONING_EFFORT must be one of: low, high, max.");
  }
  return {
    Z_AI_VISION_MODEL_TEMPERATURE: process.env["Z_AI_VISION_MODEL_TEMPERATURE"] ?? "1",
    Z_AI_VISION_MODEL_TOP_P: process.env["Z_AI_VISION_MODEL_TOP_P"] ?? "0.95",
    ...(effort === undefined ? {} : { Z_AI_VISION_REASONING_EFFORT: effort }),
  };
}

function resolveVisionServerCommand(): { command: string; args: string[] } {
  const packageJsonPath = require.resolve("@z_ai/mcp-server/package.json");
  const packageRoot = dirname(packageJsonPath);
  const packageJson: unknown = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const bin = isRecord(packageJson) ? packageJson["bin"] : undefined;
  if (!isRecord(bin)) {
    throw new Error(`${VISION_MCP_PACKAGE} does not declare its binary.`);
  }
  const binPath = bin[VISION_MCP_BIN];
  if (typeof binPath !== "string" || binPath.length === 0) {
    throw new Error(`${VISION_MCP_PACKAGE} does not declare the ${VISION_MCP_BIN} binary.`);
  }

  return {
    command: process.execPath,
    args: [
      "--import",
      new URL("./vision-fetch.mjs", import.meta.url).href,
      resolve(packageRoot, binPath),
    ],
  };
}

const SERVER_FACTORIES = {
  search: () => ({
    id: "search",
    label: "Z.ai Web Search",
    kind: "http",
  }),
  reader: () => ({
    id: "reader",
    label: "Z.ai Web Reader",
    kind: "http",
  }),
  zread: () => ({
    id: "zread",
    label: "Z.ai Zread Repository Reader",
    kind: "http",
  }),
  vision: () => {
    const visionCommand = resolveVisionServerCommand();
    return {
      id: "vision",
      label: "Z.ai Vision",
      kind: "stdio",
      command: visionCommand.command,
      args: visionCommand.args,
      env: visionEnvironment(),
    };
  },
} satisfies Record<ServerId, () => ServerConfig>;

export function httpServerUrl(id: HttpServerId, platform: ZaiPlatform): string {
  const paths = { search: "web_search_prime", reader: "web_reader", zread: "zread" };
  const host = platform === "ZHIPU" ? "open.bigmodel.cn" : "api.z.ai";
  return `https://${host}/api/mcp/${paths[id]}/mcp`;
}

export function createServer(id: ServerId): ManagedServer {
  return { ...SERVER_FACTORIES[id](), callOrder: { next: 0n, latest: 0n } };
}
