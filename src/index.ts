import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { SEARCH_TOOL, READER_TOOL, ZREAD_TOOL, VISION_TOOL } from "./curated-tools.ts";
import {
  createRegistrar,
  type CuratedDetails,
  type CuratedRequest,
  type ZaiExtensionAPI,
} from "./register-tool.ts";
import { isRecord } from "./tools.ts";
import { boundError, summarizeMcpResult, truncateForTool } from "./output.ts";
import { callMcpTool, closeServer, runExclusive } from "./connections.ts";
import {
  addActiveServer,
  getActiveServers,
  registerStatusCommand,
  warnOnceIfMissingApiKey,
} from "./runtime-state.ts";
import { ALL_SERVER_IDS, createServer, type ManagedServer, type ServerId } from "./servers.ts";
import { CredentialFormatError, hasApiKeySource } from "./auth.ts";

const EXTENSION_NAME = "pi-zai-mcp";
const RUNNING_CANCELLATION_MESSAGE = "Tool call was cancelled while running Z.AI MCP.";
const latestCallSequence = new WeakMap<ManagedServer, number>();
const nextCallSequence = new WeakMap<ManagedServer, number>();

function reserveCallSequence(owner: ManagedServer): number {
  const sequence = (nextCallSequence.get(owner) ?? 0) + 1;
  nextCallSequence.set(owner, sequence);
  latestCallSequence.set(owner, sequence);
  return sequence;
}

function isLatestCallSequence(owner: ManagedServer, sequence: number): boolean {
  return latestCallSequence.get(owner) === sequence;
}

function signalAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

async function boundCallError(
  owner: ManagedServer,
  sequence: number | undefined,
  error: unknown,
  callSignal: AbortSignal,
): Promise<never> {
  if (signalAborted(callSignal)) {
    throw new Error(RUNNING_CANCELLATION_MESSAGE);
  }
  let bounded: Error;
  try {
    bounded = await boundError(
      error,
      error instanceof CredentialFormatError ? undefined : owner.redact,
      callSignal,
    );
  } catch (cause) {
    if (signalAborted(callSignal)) {
      throw new Error(RUNNING_CANCELLATION_MESSAGE, { cause });
    }
    throw cause;
  }
  if (signalAborted(callSignal)) {
    throw new Error(RUNNING_CANCELLATION_MESSAGE);
  }
  if (sequence !== undefined && isLatestCallSequence(owner, sequence)) {
    owner.lastError = bounded.message;
  }
  throw bounded;
}

async function formatCuratedResult(
  owner: ManagedServer,
  toolName: string,
  sequence: number | undefined,
  result: unknown,
  callSignal: AbortSignal,
): Promise<AgentToolResult<CuratedDetails>> {
  try {
    callSignal.throwIfAborted();
    const text = summarizeMcpResult(result);
    if (isRecord(result) && result.isError === true) {
      throw new Error(`Z.AI MCP ${owner.id}/${toolName} failed:\n${text}`);
    }
    const truncated = await truncateForTool(owner.redact?.(text) ?? text, { signal: callSignal });
    callSignal.throwIfAborted();
    if (sequence !== undefined && isLatestCallSequence(owner, sequence)) {
      owner.lastError = undefined;
    }
    return {
      content: [{ type: "text", text: truncated.content }],
      structuredContent: {
        server: owner.id,
        tool: toolName,
        text: truncated.content,
        ...truncated.details,
      },
      details: { server: owner.id, tool: toolName, truncated: truncated.details },
    };
  } catch (error) {
    return boundCallError(owner, sequence, error, callSignal);
  }
}

function cleanArgs(args: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).filter((entry) => entry[1] !== undefined));
}

async function executeCuratedTool({
  server: owner,
  toolName,
  args,
  registry,
  signal,
  onUpdate,
}: CuratedRequest): Promise<AgentToolResult<CuratedDetails>> {
  const update = (progress: string) => {
    onUpdate?.({
      content: [{ type: "text", text: progress }],
      details: { server: owner.id, tool: toolName, progress },
    });
  };
  update(
    owner.callQueue !== undefined
      ? `Waiting for another ${owner.label} call to finish...`
      : `Starting ${owner.label} ${toolName}...`,
  );
  let callSignal: AbortSignal | undefined;
  let callSequence: number | undefined;
  let result: Awaited<ReturnType<typeof callMcpTool>>;
  try {
    result = await runExclusive(owner, signal, async (exclusiveSignal) => {
      callSignal = exclusiveSignal;
      callSequence = reserveCallSequence(owner);
      return callMcpTool(
        { server: owner, toolName, args: cleanArgs(args), registry, signal: exclusiveSignal },
        (progress) => update(owner.redact?.(progress) ?? progress),
      );
    });
  } catch (error) {
    if (callSignal === undefined) {
      throw error;
    }
    return boundCallError(owner, callSequence, error, callSignal);
  }
  const activeSignal = callSignal;
  if (activeSignal === undefined) {
    throw new Error("Z.AI MCP tool call did not start.");
  }
  return formatCuratedResult(owner, toolName, callSequence, result, activeSignal);
}

const REGISTRARS = {
  search: createRegistrar(SEARCH_TOOL, executeCuratedTool),
  reader: createRegistrar(READER_TOOL, executeCuratedTool),
  zread: createRegistrar(ZREAD_TOOL, executeCuratedTool),
  vision: createRegistrar(VISION_TOOL, executeCuratedTool),
} satisfies Record<ServerId, ReturnType<typeof createRegistrar>>;

function serverStatus(servers: readonly ManagedServer[]) {
  return servers.map((owner) => ({
    id: owner.id,
    label: owner.label,
    kind: owner.kind,
    toolRegistered: true,
    connected: owner.connectionStatus === "connected" && owner.connection !== undefined,
    connectionStatus: owner.connectionStatus ?? "lazy_not_connected_until_first_use",
    lastError: owner.lastError,
  }));
}

function activeServerStatus(session: object) {
  const order = new Map<ServerId, number>(ALL_SERVER_IDS.map((id, index) => [id, index]));
  return serverStatus(
    getActiveServers(session).toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
  );
}

export function registerZaiMcpStatusCommand(pi: ZaiExtensionAPI): void {
  registerStatusCommand(pi, (session) => JSON.stringify(activeServerStatus(session), null, 2));
}

export function registerZaiMcpServer(pi: ZaiExtensionAPI, serverId: ServerId): void {
  // Shared Pi services can bind concurrent or successive sessions to the same tool definition.
  const activeSessions = new WeakMap<object, { server: ManagedServer; remove: () => void }>();
  REGISTRARS[serverId](pi, (session) => {
    const binding = activeSessions.get(session);
    if (binding === undefined) {
      throw new Error("Z.AI MCP session is not active.");
    }
    return binding.server;
  });
  pi.on("session_start", (_event, ctx) => {
    if (!activeSessions.has(ctx.sessionManager)) {
      const server = createServer(serverId);
      activeSessions.set(ctx.sessionManager, {
        server,
        remove: addActiveServer(ctx.sessionManager, server),
      });
    }
    warnOnceIfMissingApiKey(
      ctx.sessionManager,
      () => hasApiKeySource(ctx.modelRegistry),
      () => {
        const message = `[${EXTENSION_NAME}] No Z.ai API key found. Set Z_AI_API_KEY/ZAI_API_KEY/ZAI_CODING_CN_API_KEY or use Pi /login for a Z.AI provider. Z.ai MCP tools will fail until configured.`;
        if (ctx.hasUI) {
          ctx.ui.notify(message, "warning");
        } else {
          console.warn(message);
        }
      },
    );
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    const binding = activeSessions.get(ctx.sessionManager);
    if (binding !== undefined) {
      activeSessions.delete(ctx.sessionManager);
      binding.remove();
      await closeServer(binding.server);
    }
  });
}
