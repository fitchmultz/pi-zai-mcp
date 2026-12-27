import {
  Client,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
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
if (!isRecord(packageJson) || typeof packageJson.version !== "string") {
  throw new Error("Missing pi-zai-mcp package version.");
}
const EXTENSION_VERSION = packageJson.version;
const DEFAULT_TIMEOUT_MS = 300_000;
const SHUTDOWN_TIMEOUT_MS = 1_000;

function configuredTimeoutMs(): number {
  const raw = process.env.Z_AI_MCP_TIMEOUT_MS;
  if (raw === undefined || raw.length === 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647
    ? parsed
    : DEFAULT_TIMEOUT_MS;
}

function ownConnection(connection: Readonly<Pick<Connection, "client" | "transport">>): Connection {
  const { client, transport } = connection;
  const ended = new Promise<void>((resolve) => {
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- QX-001: The MCP Client exposes onclose, not an EventTarget.
    client.onclose = resolve;
  });
  const closeTransport = transport.close.bind(transport);
  let closing: Promise<void> | undefined;
  const close = (terminateTimeoutMs = SHUTDOWN_TIMEOUT_MS) => {
    closing ??= (async () => {
      if (transport instanceof StreamableHTTPClientTransport && transport.sessionId !== undefined) {
        await settleWithin(transport.terminateSession(), terminateTimeoutMs);
      }
      // SDK initialize failure may already clear pid while its child is still closing.
      const spawned = transport instanceof StdioClientTransport && client.transport === transport;
      await closeTransport().catch(() => null);
      if (spawned) {
        await ended;
      }
    })();
    return closing;
  };
  // MCP 2.6 closes HTTP itself on handshake failure. DELETE needs its still-live abort signal.
  if (transport instanceof StreamableHTTPClientTransport) {
    transport.close = close;
  }
  return { ...connection, close };
}

function invalidate(owner: ManagedServer, connection: Connection): void {
  if (owner.connection === connection) {
    owner.connection = undefined;
    owner.connectionStatus = "disconnected";
  }
}

async function disconnect(owner: ManagedServer, connection: Connection): Promise<void> {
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
  createConnection: () =>
    | Readonly<Pick<Connection, "client" | "transport">>
    | Promise<Readonly<Pick<Connection, "client" | "transport">>>,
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
    connection = ownConnection(await createConnection());
    // Credential providers may finish after the caller has already timed out.
    if (combinedSignal.aborted) {
      await connection.close();
      throw new Error(abortMessage());
    }
    owner.connection = connection;
    const current = connection;
    const ended = connection.client.onclose;
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- QX-001: Chain the SDK onclose callback before invalidating this connection.
    connection.client.onclose = () => {
      ended?.();
      if (owner.connection === current && owner.closed !== true) {
        owner.lastError = "Z.AI MCP connection closed.";
      }
      invalidate(owner, current);
    };
    await connection.client.connect(connection.transport, {
      signal: combinedSignal,
      timeout,
    });
    throwIfAborted(combinedSignal, abortMessage());
    if (owner.closed === true || owner.connection !== connection) {
      throw new Error("Z.AI MCP connection closed while connecting.");
    }
    owner.connectionStatus = "connected";
    return connection.client;
  };
  const attempt = withAbort(initialize(), combinedSignal, abortMessage).catch(
    async (error: unknown) => {
      if (connection !== undefined) {
        await disconnect(owner, connection);
      }
      owner.connectionStatus = owner.closed === true ? "disconnected" : "failed";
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
  return connectWith(owner, signal, async () => {
    const { redact, remember } = createCredentialRedactor();
    owner.redact = redact;
    const auth = await getServiceAuth(registry, remember);
    if (auth === undefined) {
      throw new Error(
        "Missing Z.ai API key. Set Z_AI_API_KEY/ZAI_API_KEY/ZAI_CODING_CN_API_KEY or run pi /login for the zai or zai-coding-cn provider.",
      );
    }
    const client = new Client({ name: "pi-zai-mcp", version: EXTENSION_VERSION });
    if (owner.kind === "http") {
      return {
        client,
        transport: new StreamableHTTPClientTransport(
          new URL(httpServerUrl(owner.id, auth.platform)),
          {
            requestInit: { headers: { Authorization: `Bearer ${auth.key}` } },
          },
        ),
      };
    }
    const configuredMode = owner.env.Z_AI_MODE;
    const env: Record<string, string> = {
      ...owner.env,
      Z_AI_MODE:
        configuredMode === undefined || configuredMode.length === 0
          ? auth.platform
          : configuredMode,
      Z_AI_API_KEY: auth.key,
    };
    env.Z_AI_VISION_CHAT_COMPLETIONS_URL = visionCompletionsUrl(env, auth.platform);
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
  const sessionId =
    connection.transport instanceof StreamableHTTPClientTransport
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
    (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) ||
    (sessionId !== undefined && error instanceof SdkHttpError && error.data.status === 404)
  );
}

async function settleWithin(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    promise.catch(() => null),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  if (timer !== undefined) {
    clearTimeout(timer);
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
  owner.closePromise = Promise.allSettled([
    connection?.close(terminateTimeoutMs),
    disconnecting,
  ]).then(() => undefined);
  return owner.closePromise;
}
