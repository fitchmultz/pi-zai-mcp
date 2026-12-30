import type { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type * as McpClient from "@modelcontextprotocol/client";
import type * as McpStdio from "@modelcontextprotocol/client/stdio";
import { createRequire } from "node:module";
import { createCredentialRedactor, getServiceAuth } from "./auth.ts";
import {
  httpServerUrl,
  visionCompletionsUrl,
  type ManagedServer,
  type Connection,
} from "./servers.ts";
import type { CuratedRequest, Registry } from "./register-tool.ts";
import { isRecord } from "./tools.ts";

const require = createRequire(import.meta.url);
const packageJson: unknown = require("../package.json");
if (!isRecord(packageJson) || typeof packageJson["version"] !== "string") {
  throw new Error("Missing pi-zai-mcp package version.");
}
const EXTENSION_VERSION = packageJson["version"];
const DEFAULT_TIMEOUT_MS = 300_000;
const SHUTDOWN_TIMEOUT_MS = 1_000;

type McpClientModule = typeof McpClient;
type McpStdioModule = typeof McpStdio;

let mcpClientModulePromise: Promise<McpClientModule> | undefined;
let mcpClientModule: McpClientModule | undefined;
let mcpStdioModulePromise: Promise<McpStdioModule> | undefined;

function loadMcpClientModule(): Promise<McpClientModule> {
  mcpClientModulePromise ??= (async () => {
    try {
      const module = await import("@modelcontextprotocol/client");
      mcpClientModule = module;
      return module;
    } catch (error) {
      mcpClientModulePromise = undefined;
      throw error;
    }
  })();
  return mcpClientModulePromise;
}

function loadMcpStdioModule(): Promise<McpStdioModule> {
  mcpStdioModulePromise ??= (async () => {
    try {
      return await import("@modelcontextprotocol/client/stdio");
    } catch (error) {
      mcpStdioModulePromise = undefined;
      throw error;
    }
  })();
  return mcpStdioModulePromise;
}

function isStreamableHttpTransport(
  transport: Connection["transport"],
): transport is StreamableHTTPClientTransport {
  return (
    mcpClientModule !== undefined &&
    transport instanceof mcpClientModule.StreamableHTTPClientTransport
  );
}

function configuredTimeoutMs(): number {
  const raw = process.env["Z_AI_MCP_TIMEOUT_MS"];
  if (raw === undefined || raw.length === 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647
    ? parsed
    : DEFAULT_TIMEOUT_MS;
}

type PreparedConnection = Pick<Connection, "client" | "transport"> & {
  readonly resumeSession?: (sessionId: string) => StreamableHTTPClientTransport;
};

async function closeHttp(
  transport: StreamableHTTPClientTransport,
  sessionId: string,
  terminateTimeoutMs: number,
  resumeSession?: PreparedConnection["resumeSession"],
): Promise<void> {
  const active = resumeSession?.(sessionId) ?? transport;
  try {
    if (active !== transport) {
      const { protocolVersion } = transport;
      if (protocolVersion !== undefined) {
        active.setProtocolVersion(protocolVersion);
      }
      await active.start();
    }
    await withAbort(active.terminateSession(), AbortSignal.timeout(terminateTimeoutMs), () => "");
  } finally {
    if (active !== transport) {
      await active.close().catch(() => null);
    }
  }
}

function ownConnection(connection: PreparedConnection, onClosed: () => void) {
  const { client, transport, resumeSession } = connection;
  let connected = false;
  let transportClosed = false;
  const ended = new Promise<void>((resolve) => {
    client.onclose = () => {
      transportClosed = true;
      resolve();
      onClosed();
    };
  });
  const initialize = async (signal: AbortSignal, timeout: number) => {
    await client.connect(transport, { signal, timeout });
    connected = true;
  };
  let closing: Promise<void> | undefined;
  const close = (terminateTimeoutMs = SHUTDOWN_TIMEOUT_MS) => {
    closing ??= (async () => {
      if (isStreamableHttpTransport(transport)) {
        const { sessionId } = transport;
        if (sessionId !== undefined) {
          // A failing initialize closes the SDK transport and aborts any DELETE using its signal.
          await closeHttp(
            transport,
            sessionId,
            terminateTimeoutMs,
            connected && client.transport === transport ? undefined : resumeSession,
          ).catch(() => null);
        }
        if (!transportClosed) {
          await transport.close().catch(() => null);
        }
        return;
      }
      // SDK initialize failure may already clear pid while its child is still closing.
      const spawned = client.transport === transport;
      await Promise.resolve()
        .then(() => transport.close())
        .catch(() => null);
      if (spawned) {
        await ended;
      }
    })();
    return closing;
  };
  return { client, transport, initialize, close };
}

function invalidate(owner: ManagedServer, connection: Connection): void {
  if (owner.connection === connection) {
    owner.connection = undefined;
    owner.connectionStatus = "disconnected";
  }
}

async function disconnect(owner: ManagedServer, connection: Connection): Promise<void> {
  invalidate(owner, connection);
  const closing = Promise.resolve()
    .then(() => connection.close())
    .catch(() => undefined);
  if (owner.closed !== true) {
    owner.disconnectPromise = closing;
  }
  try {
    await closing;
  } finally {
    if (owner.disconnectPromise === closing) {
      owner.disconnectPromise = undefined;
    }
  }
}

function serverSignal(owner: ManagedServer, signal: AbortSignal | undefined): AbortSignal {
  owner.controller ??= new AbortController();
  return signal === undefined
    ? owner.controller.signal
    : AbortSignal.any([signal, owner.controller.signal]);
}

export async function connectWith(
  owner: ManagedServer,
  signal: AbortSignal | undefined,
  createConnection: (signal: AbortSignal) => PreparedConnection | Promise<PreparedConnection>,
): Promise<Client> {
  if (owner.closed === true) {
    throw new Error("Z.AI MCP connection owner has shut down.");
  }
  if (owner.connectPromise !== undefined) {
    return withAbort(
      owner.connectPromise,
      signal,
      () => "Tool call was cancelled while connecting to Z.AI MCP.",
    );
  }
  if (owner.connection !== undefined) {
    return owner.connection.client;
  }
  const timeout = configuredTimeoutMs();
  const deadline = AbortSignal.timeout(timeout);
  const combinedSignal = AbortSignal.any([serverSignal(owner, signal), deadline]);
  const abortMessage = () =>
    deadline.aborted
      ? "Connecting to Z.AI MCP timed out."
      : "Tool call was cancelled while connecting to Z.AI MCP.";
  owner.connectionStatus = "connecting";
  let connection: Connection | undefined;
  const initialize = async () => {
    await owner.disconnectPromise;
    throwIfAborted(combinedSignal, abortMessage());
    await loadMcpClientModule();
    const prepared = await createConnection(combinedSignal);
    const created = ownConnection(prepared, () => {
      if (owner.connection === created && owner.closed !== true) {
        owner.lastError = "Z.AI MCP connection closed.";
      }
      invalidate(owner, created);
    });
    connection = created;
    // Credential providers may finish after the caller has already timed out.
    if (combinedSignal.aborted) {
      await created.close().catch(() => null);
      throw new Error(abortMessage());
    }
    owner.connection = created;
    await created.initialize(combinedSignal, timeout);
    throwIfAborted(combinedSignal, abortMessage());
    if (owner.closed === true || owner.connection !== created) {
      throw new Error("Z.AI MCP connection closed while connecting.");
    }
    owner.connectionStatus = "connected";
    return created.client;
  };
  const attempt = withAbort(initialize(), combinedSignal, abortMessage).catch(
    async (error: unknown) => {
      try {
        if (connection !== undefined) {
          await disconnect(owner, connection);
        }
      } finally {
        owner.connectionStatus = owner.closed === true ? "disconnected" : "failed";
      }
      throw error;
    },
  );
  owner.connectPromise = attempt;
  try {
    return await attempt;
  } finally {
    if (owner.connectPromise === attempt) {
      owner.connectPromise = undefined;
    }
  }
}

async function connect(
  owner: ManagedServer,
  registry: Registry,
  signal: AbortSignal,
): Promise<Client> {
  const clientModule = await loadMcpClientModule();
  return connectWith(owner, signal, async (connectSignal) => {
    const { redact, remember } = createCredentialRedactor();
    if (owner.closed !== true) {
      owner.redact = redact;
    }
    const auth = await getServiceAuth(registry, remember, connectSignal);
    if (auth === undefined) {
      throw new Error(
        "Missing Z.ai API key. Set Z_AI_API_KEY/ZAI_API_KEY/ZAI_CODING_CN_API_KEY or run pi /login for the zai or zai-coding-cn provider.",
      );
    }
    const client = new clientModule.Client({ name: "pi-zai-mcp", version: EXTENSION_VERSION });
    if (owner.kind === "http") {
      const url = new URL(httpServerUrl(owner.id, auth.platform));
      const requestInit = { headers: { Authorization: `Bearer ${auth.key}` } };
      return {
        client,
        transport: new clientModule.StreamableHTTPClientTransport(url, { requestInit }),
        resumeSession: (sessionId) =>
          new clientModule.StreamableHTTPClientTransport(url, { requestInit, sessionId }),
      };
    }
    const { StdioClientTransport } = await loadMcpStdioModule();
    const configuredMode = owner.env["Z_AI_MODE"];
    const env: Record<string, string> = {
      ...owner.env,
      Z_AI_MODE:
        configuredMode === undefined || configuredMode.length === 0
          ? auth.platform
          : configuredMode,
      Z_AI_API_KEY: auth.key,
    };
    env["Z_AI_VISION_CHAT_COMPLETIONS_URL"] = visionCompletionsUrl(env, auth.platform);
    return {
      client,
      transport: new StdioClientTransport({
        command: owner.command,
        args: owner.args,
        env,
        stderr: "ignore",
      }),
    };
  });
}

function throwIfAborted(signal: AbortSignal | undefined, message: string): void {
  if (signal?.aborted === true) {
    throw new Error(message);
  }
}

async function withAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  message: () => string,
): Promise<T> {
  if (signal === undefined) {
    return promise;
  }
  if (signal.aborted) {
    promise.catch(() => null);
    throw new Error(message());
  }
  const cancelled = Promise.withResolvers<never>();
  const onAbort = () => {
    cancelled.reject(new Error(message()));
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([promise, cancelled.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export async function runExclusive<T>(
  owner: ManagedServer,
  signal: AbortSignal | undefined,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const combinedSignal = serverSignal(owner, signal);
  let cancellation =
    owner.callQueue === undefined
      ? "Tool call was cancelled before it started."
      : "Tool call was cancelled while waiting for another Z.AI MCP call to finish.";
  const previous = owner.callQueue ?? Promise.resolve();
  const run = previous
    .catch(() => null)
    .then(() => {
      throwIfAborted(signal, "Tool call was cancelled before it started.");
      if (owner.closed === true) {
        throw new Error("Z.AI MCP connection owner has shut down.");
      }
      cancellation = "Tool call was cancelled while running Z.AI MCP.";
      return operation(combinedSignal);
    });
  const clearQueue = () => {
    if (owner.callQueue === queueTail) {
      owner.callQueue = undefined;
    }
  };
  const queueTail = run.then(clearQueue, clearQueue);
  owner.callQueue = queueTail;
  return withAbort(run, combinedSignal, () => cancellation);
}

export async function callMcpTool(
  {
    server: owner,
    toolName,
    args,
    registry,
    signal: combinedSignal,
  }: Omit<CuratedRequest, "onUpdate"> & { readonly signal: AbortSignal },
  onProgress?: (message: string) => void,
): ReturnType<Client["callTool"]> {
  throwIfAborted(combinedSignal, "Tool call was cancelled before it started.");
  onProgress?.(`Connecting to ${owner.label}...`);
  await connect(owner, registry, combinedSignal);
  throwIfAborted(combinedSignal, "Tool call was cancelled before it reached Z.AI MCP.");
  const connection = owner.connection;
  if (connection === undefined) {
    throw new Error("Z.AI MCP connection closed before the call started.");
  }
  onProgress?.(`Calling ${owner.label} ${toolName}...`);
  const sessionId = isStreamableHttpTransport(connection.transport)
    ? connection.transport.sessionId
    : undefined;
  try {
    return await connection.client.callTool(
      { name: toolName, arguments: args },
      {
        signal: combinedSignal,
        timeout: configuredTimeoutMs(),
        resetTimeoutOnProgress: true,
        onprogress: (progress) => {
          if (progress.message !== undefined && progress.message.length > 0) {
            onProgress?.(progress.message);
          }
        },
      },
    );
  } catch (error) {
    if (shouldDisconnect(error, combinedSignal, sessionId)) {
      // The vendor ignores MCP cancellation; finish disposal before releasing this server's queue.
      await disconnect(owner, connection);
    }
    throw error;
  }
}

function shouldDisconnect(
  error: unknown,
  signal: AbortSignal,
  sessionId: string | undefined,
): boolean {
  return (
    signal.aborted ||
    (mcpClientModule !== undefined &&
      error instanceof mcpClientModule.SdkError &&
      error.code === mcpClientModule.SdkErrorCode.RequestTimeout) ||
    (sessionId !== undefined &&
      mcpClientModule !== undefined &&
      error instanceof mcpClientModule.SdkHttpError &&
      error.data.status === 404)
  );
}

export async function closeServer(
  owner: ManagedServer,
  terminateTimeoutMs = SHUTDOWN_TIMEOUT_MS,
): Promise<void> {
  if (owner.closePromise !== undefined) {
    return owner.closePromise;
  }
  owner.closed = true;
  owner.controller?.abort();
  const connection = owner.connection;
  const connecting = owner.connectPromise;
  const disconnecting = owner.disconnectPromise;
  owner.connection = undefined;
  owner.connectionStatus = "disconnected";
  owner.connectPromise = undefined;
  owner.callQueue = undefined;
  connecting?.catch(() => null);
  owner.closePromise = Promise.allSettled([
    connection?.close(terminateTimeoutMs),
    disconnecting,
  ]).then(() => undefined);
  return owner.closePromise;
}
