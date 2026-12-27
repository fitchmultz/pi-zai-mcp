import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import type { ManagedServer } from "./servers.ts";
import { renderCuratedResult } from "./tools.ts";

export type SessionLifecycleContext = Readonly<{
  hasUI: boolean;
  modelRegistry: Registry;
  sessionManager: object;
  ui: Readonly<Pick<ExtensionContext["ui"], "notify">>;
}>;
type SessionLifecycleHandler = (
  event: unknown,
  ctx: SessionLifecycleContext,
) => Promise<void> | void;
export type StatusCommand = Readonly<{
  description: string;
  handler: (
    args: string,
    ctx: Readonly<{
      hasUI: boolean;
      mode: ExtensionContext["mode"];
      sessionManager: object;
      ui: Readonly<Pick<ExtensionContext["ui"], "notify">>;
    }>,
  ) => Promise<void>;
}>;
export type ZaiExtensionAPI = Readonly<Pick<ExtensionAPI, "registerTool">> & {
  readonly on: ((event: "session_start", handler: SessionLifecycleHandler) => () => void) &
    ((event: "session_shutdown", handler: SessionLifecycleHandler) => () => void);
  readonly registerCommand: (name: string, command: StatusCommand) => void;
};
export type Registry = Readonly<
  Pick<ExtensionContext["modelRegistry"], "getAll" | "getProviderAuthStatus" | "getProviderAuth">
>;
export type CuratedDetails = Readonly<{
  server: string;
  tool: string;
  progress?: string;
  truncated?: Readonly<{ truncated: boolean; file?: string }>;
}>;
type ToolUpdate = Readonly<{
  content: readonly Readonly<{ type: "text"; text: string }>[];
  details: CuratedDetails;
}>;
export type CuratedRequest = Readonly<{
  server: ManagedServer;
  toolName: string;
  args: Readonly<Record<string, unknown>>;
  registry: Registry;
  signal: AbortSignal | undefined;
  onUpdate: ((result: ToolUpdate) => void) | undefined;
}>;
type ToolArgs<T extends TSchema> = Readonly<
  Parameters<NonNullable<ToolDefinition<T, CuratedDetails, unknown>["renderCall"]>>[0]
>;
export type CuratedToolConfig<T extends TSchema> = Readonly<
  Pick<
    ToolDefinition<T, CuratedDetails, unknown>,
    "name" | "label" | "description" | "promptSnippet" | "renderCall"
  >
> & {
  readonly parameters: Readonly<T>;
  readonly promptGuidelines?: readonly string[];
  readonly toMcpToolName: (params: ToolArgs<T>) => string;
  readonly toMcpArgs: (params: ToolArgs<T>, cwd: string) => Record<string, unknown>;
};
const OUTCOME_SCHEMA = Type.Object(
  {
    server: Type.String(),
    tool: Type.String(),
    text: Type.String(),
    truncated: Type.Boolean(),
    file: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export function createRegistrar<T extends TSchema>(
  config: CuratedToolConfig<T>,
  execute: (request: CuratedRequest) => Promise<AgentToolResult<CuratedDetails>>,
): (pi: ZaiExtensionAPI, serverFor: (session: object) => ManagedServer) => void {
  return (pi, serverFor) => {
    pi.registerTool<T, CuratedDetails, unknown>({
      name: config.name,
      label: config.label,
      description: config.description,
      ...(config.promptSnippet === undefined ? {} : { promptSnippet: config.promptSnippet }),
      ...(config.promptGuidelines === undefined
        ? {}
        : { promptGuidelines: [...config.promptGuidelines] }),
      parameters: config.parameters,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
      outputSchema: OUTCOME_SCHEMA,
      ...(config.renderCall === undefined ? {} : { renderCall: config.renderCall }),
      renderResult: renderCuratedResult,
      execute(_toolCallId, params, signal, onUpdate, ctx) {
        return execute({
          server: serverFor(ctx.sessionManager),
          toolName: config.toMcpToolName(params),
          args: config.toMcpArgs(params, ctx.cwd),
          registry: ctx.modelRegistry,
          signal,
          onUpdate: (result) => {
            onUpdate?.({ ...result, content: [...result.content] });
          },
        });
      },
    });
  };
}
