import type { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type * as McpClient from "@modelcontextprotocol/client";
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
  resumeSession: PreparedConnection["resumeSession"],
  SdkHttpError: McpClientModule["SdkHttpError"],
  failures: string[],
): Promise<void> {
  let resumed: StreamableHTTPClientTransport | undefined;
  try {
    resumed = resumeSession?.(sessionId);
    if (resumed !== undefined) {
      const { protocolVersion } = transport;
      if (protocolVersion !== undefined) {
        resumed.setProtocolVersion(protocolVersion);
      }
      await resumed.start();
    }
    await withAbort(
      (resumed ?? transport).terminateSession(),
      AbortSignal.timeout(terminateTimeoutMs),
      () => "Z.AI MCP session termination timed out.",
    );
  } catch (error) {
    if (!(error instanceof SdkHttpError && error.status === 404)) {
      failures.push("terminate HTTP session");
    }
  } finally {
    if (resumed !== undefined) {
      try {
        await resumed.close();
      } catch {
        failures.push("close resumed HTTP transport");
      }
    }
  }
}

function ownConnection(
  owner: ManagedServer,
  connection: PreparedConnection,
  { StreamableHTTPClientTransport, SdkHttpError, SdkError, SdkErrorCode }: McpClientModule,
  onClosed: () => void,
) {
  const { client, transport, resumeSession } = connection;
  const http = transport instanceof StreamableHTTPClientTransport;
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
    if (transportClosed) {
      throw new Error("Z.AI MCP connection closed while connecting.");
    }
    connected = true;
  };
  let closing: Promise<void> | undefined;
  const close = (terminateTimeoutMs = SHUTDOWN_TIMEOUT_MS) => {
    closing ??= (async () => {
      const failures: string[] = [];
      if (http && transport.sessionId !== undefined) {
        // A failing initialize closes the SDK transport and aborts any DELETE using its signal.
        await closeHttp(
          transport,
          transport.sessionId,
          terminateTimeoutMs,
          connected && client.transport === transport ? undefined : resumeSession,
          SdkHttpError,
          failures,
        );
      }
      if (!transportClosed) {
        // SDK initialize failure may already clear pid while its child is still closing.
        const waitForChild = !http && client.transport === transport;
        try {
          await transport.close();
          if (waitForChild) {
            await ended;
          }
        } catch {
          failures.push("close transport");
        }
      }
      if (failures.length > 0) {
        // Session teardown is best effort. Never expose SDK error data or replace a call error.
        try {
          process.stderr.write(`Z.AI MCP ${owner.id} cleanup failed: ${failures.join("; ")}.\n`);
        } catch {
          // The diagnostic stream may already be closed during host shutdown.
        }
      }
    })();
    return closing;
  };
  const shouldDisconnect: Connection["shouldDisconnect"] = (error, sessionId) =>
    (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) ||
    (sessionId !== undefined && error instanceof SdkHttpError && error.status === 404);
  return { client, transport, initialize, close, shouldDisconnect };
}

function invalidate(owner: ManagedServer, connection: Connection): void {
  if (owner.connection === connection) {
    owner.connection = undefined;
    owner.connectionStatus = "disconnected";
  }
}

async function disconnect(owner: ManagedServer, connection: Connection): Promise<void> {
  if (owner.closed === true) {
    return; // Shutdown already owns the active connection and any pending disconnect.
  }
  invalidate(owner, connection);
  const closing = connection.close();
  owner.disconnectPromise = closing;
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
  createConnection: (
    signal: AbortSignal,
    clientModule: McpClientModule,
  ) => PreparedConnection | Promise<PreparedConnection>,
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
    const clientModule = await import("@modelcontextprotocol/client");
    throwIfAborted(combinedSignal, abortMessage());
    const prepared = await createConnection(combinedSignal, clientModule);
    const created = ownConnection(owner, prepared, clientModule, () => {
      if (
        owner.connection === created &&
        owner.connectionStatus === "connected" &&
        owner.closed !== true
      ) {
        owner.lastError = "Z.AI MCP connection closed.";
        invalidate(owner, created);
      }
    });
    connection = created;
    // Credential providers may finish after the caller has already timed out.
    if (combinedSignal.aborted) {
      await created.close();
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
  return connectWith(owner, signal, async (connectSignal, clientModule) => {
    const { redact, remember } = createCredentialRedactor();
    if (owner.closed !== true) {
      owner.redact = redact;
    }
    const auth = await getServiceAuth(registry, remember, connectSignal);
    connectSignal.throwIfAborted();
    if (auth === undefined) {
      throw new Error(
        "Missing Z.ai API key. Set Z_AI_API_KEY/ZAI_API_KEY/ZAI_CODING_CN_API_KEY or run pi /login for the zai or zai-coding-cn provider.",
      );
    }
    const clientInfo = { name: "pi-zai-mcp", version: EXTENSION_VERSION };
    if (owner.kind === "http") {
      const url = new URL(httpServerUrl(owner.id, auth.platform));
      const requestInit = { headers: { Authorization: `Bearer ${auth.key}` } };
      return {
        client: new clientModule.Client(clientInfo),
        transport: new clientModule.StreamableHTTPClientTransport(url, { requestInit }),
        resumeSession: (sessionId) =>
          new clientModule.StreamableHTTPClientTransport(url, { requestInit, sessionId }),
      };
    }
    const { StdioClientTransport } = await import("@modelcontextprotocol/client/stdio");
    connectSignal.throwIfAborted();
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
      client: new clientModule.Client(clientInfo),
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
    return Promise.race([Promise.reject(new Error(message())), promise]);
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
  const run = previous.then(() => {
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
  const sessionId =
    "sessionId" in connection.transport ? connection.transport.sessionId : undefined;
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
    if (combinedSignal.aborted || connection.shouldDisconnect(error, sessionId)) {
      // The vendor ignores MCP cancellation; finish disposal before releasing this server's queue.
      await disconnect(owner, connection);
    }
    throw error;
  }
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
  const disconnecting = owner.disconnectPromise;
  owner.connection = undefined;
  owner.connectionStatus = "disconnected";
  owner.connectPromise = undefined;
  owner.callQueue = undefined;
  owner.closePromise = Promise.all([disconnecting, connection?.close(terminateTimeoutMs)]).then(
    () => undefined,
  );
  return owner.closePromise;
}
