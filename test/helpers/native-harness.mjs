import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { InMemoryCredentialStore, validateToolArguments } from "@earendil-works/pi-ai";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  initTheme,
} from "@earendil-works/pi-coding-agent";
import { isRecord } from "../../src/tools.ts";
import { isolateEnv } from "./env.mjs";

export const PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));
let modelStoreCounter = 0;

/** @typedef {import("node:test").TestContext} TestContext */
/** @typedef {import("@earendil-works/pi-coding-agent").AgentSession} NativeSession */
/** @typedef {Readonly<{root: string; agentDir: string; childHome: string; logPath: string}>} NativeFixture */
/** @typedef {Readonly<{session: NativeSession; notifications: readonly string[]; errors: readonly unknown[]; close: () => Promise<void>}>} BoundSession */

/**
 * Extracts the first text content block from a tool result.
 * @param {Readonly<{content: readonly Readonly<{type: string; text?: string}>[]}>} result
 * @returns {string}
 */
export function textContent(result) {
  const first = result.content[0];
  assert.ok(first !== undefined && first.type === "text" && typeof first.text === "string");
  return first.text;
}

/**
 * Creates an isolated temporary directory + clean process.env for one native test.
 * @param {TestContext} t
 * @param {Readonly<Record<string, string | undefined>>} [extraEnv]
 * @returns {Promise<NativeFixture>}
 */
export async function createNativeFixture(t, extraEnv = {}) {
  const root = await mkdtemp(join(tmpdir(), "zai-mcp-native-"));
  const agentDir = join(root, "agent");
  const childHome = join(root, "child-home");
  const logPath = join(root, "selected-private.log");
  await Promise.all([mkdir(agentDir), mkdir(childHome), writeFile(logPath, "", { mode: 0o600 })]);
  t.after(() => rm(root, { recursive: true, force: true }));
  isolateEnv(t, {
    PI_CODING_AGENT_DIR: agentDir,
    PI_OFFLINE: "1",
    HOME: childHome,
    ZAI_MCP_LOG_PATH: logPath,
    ANTHROPIC_AUTH_TOKEN: "synthetic-unrelated-secret",
    OPENAI_API_KEY: "synthetic-other-secret",
    NODE_OPTIONS: "--no-warnings",
    Z_AI_VISION_MODEL_MAX_TOKENS: "42",
    Z_AI_BASE_URL: "https://api.z.ai/api/coding/paas/v4",
    Z_AI_API_KEY: undefined,
    ZAI_API_KEY: undefined,
    ZAI_CODING_CN_API_KEY: undefined,
    Z_AI_VISION_MODEL: undefined,
    Z_AI_VISION_MODEL_TEMPERATURE: undefined,
    Z_AI_VISION_MODEL_TOP_P: undefined,
    Z_AI_VISION_REASONING_EFFORT: undefined,
    PLATFORM_MODE: undefined,
    Z_AI_MODE: undefined,
    Z_AI_MCP_TIMEOUT_MS: undefined,
    SERVER_NAME: undefined,
    ...extraEnv,
  });
  return { root, agentDir, childHome, logPath };
}

/**
 * Opens an isolated AgentSession bound to this package's extension resources.
 * @param {TestContext} t
 * @param {Readonly<{
 *   cwd: string;
 *   agentDir: string;
 *   useFileSettings?: boolean;
 *   additionalExtensionPaths?: readonly string[];
 *   resolveProjectTrust?: () => Promise<boolean>;
 * }>} options
 * @returns {Promise<BoundSession>}
 */
export async function openBoundSession(t, options) {
  initTheme("dark", false);
  const settingsManager =
    options.useFileSettings === true
      ? SettingsManager.create(options.cwd, options.agentDir, { projectTrusted: false })
      : SettingsManager.inMemory();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    modelsStorePath: join(options.agentDir, `models-store-${++modelStoreCounter}.json`),
    allowModelNetwork: false,
  });
  const services = await createAgentSessionServices({
    cwd: options.cwd,
    agentDir: options.agentDir,
    modelRuntime,
    settingsManager,
    resourceLoaderOptions: {
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      ...(options.additionalExtensionPaths === undefined
        ? {}
        : {
            noExtensions: true,
            additionalExtensionPaths: [...options.additionalExtensionPaths],
          }),
    },
    ...(options.resolveProjectTrust === undefined
      ? {}
      : { resourceLoaderReloadOptions: { resolveProjectTrust: options.resolveProjectTrust } }),
  });
  const bind = createBinder(t, () =>
    createAgentSessionFromServices({
      services,
      sessionManager: SessionManager.inMemory(options.cwd),
      noTools: "builtin",
    }),
  );
  return bind();
}

/**
 * Creates a session binder sharing a single loaded AgentSessionServices instance across multiple sessions.
 * @param {TestContext} t
 * @param {Readonly<{ cwd: string; agentDir: string }>} options
 * @returns {Promise<() => Promise<BoundSession>>}
 */
export async function createSharedServicesBinder(t, options) {
  initTheme("dark", false);
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    modelsStorePath: join(options.agentDir, `models-store-${++modelStoreCounter}.json`),
    allowModelNetwork: false,
  });
  const services = await createAgentSessionServices({
    cwd: options.cwd,
    agentDir: options.agentDir,
    modelRuntime,
    settingsManager: SettingsManager.inMemory(),
    resourceLoaderOptions: {
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      additionalExtensionPaths: [PACKAGE_ROOT],
    },
  });
  return createBinder(t, () =>
    createAgentSessionFromServices({
      services,
      sessionManager: SessionManager.inMemory(options.cwd),
      noTools: "builtin",
    }),
  );
}

/**
 * @param {TestContext} t
 * @param {() => Promise<Readonly<{ session: NativeSession }>>} createSession
 * @returns {() => Promise<BoundSession>}
 */
function createBinder(t, createSession) {
  return async () => {
    const { session } = await createSession();
    /** @type {string[]} */
    const notifications = [];
    /** @type {unknown[]} */
    const errors = [];
    await session.bindExtensions({
      mode: "rpc",
      onError: /** @param {unknown} error */ (error) => {
        errors.push(error);
      },
      uiContext: {
        ...session.extensionRunner.createContext().ui,
        notify: (text) => {
          notifications.push(text);
        },
      },
    });
    let closed = false;
    const close = async () => {
      if (closed) {
        return;
      }
      closed = true;
      await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      session.dispose();
    };
    t.after(close);
    return { session, notifications, errors, close };
  };
}

/**
 * Validates arguments against Pi's schema validator and executes a registered tool.
 * @param {NativeSession} session
 * @param {string} name
 * @param {Readonly<Record<string, string>>} args
 * @param {AbortSignal} [signal]
 * @param {(result: Readonly<{content: readonly Readonly<{type: string; text?: string}>[]}>) => void} [onUpdate]
 * @returns {Promise<import("@earendil-works/pi-coding-agent").AgentToolResult<unknown>>}
 */
export function invokeTool(session, name, args, signal, onUpdate) {
  const tool = session.extensionRunner.getToolDefinition(name);
  assert.ok(tool !== undefined);
  const params = /** @type {unknown} */ (
    validateToolArguments(tool, {
      type: "toolCall",
      id: "native-regression",
      name,
      arguments: args,
    })
  );
  return tool.execute(
    "native-regression",
    params,
    signal,
    onUpdate,
    session.extensionRunner.createToolContext("fixture-call", undefined),
  );
}

/**
 * Runs /zai-mcp-status and parses the JSON notification entries.
 * @param {NativeSession} session
 * @param {readonly string[]} notifications
 * @returns {Promise<Readonly<Record<string, unknown>>[]>}
 */
export async function readStatusEntries(session, notifications) {
  await session.prompt("/zai-mcp-status");
  const json = notifications.at(-1);
  assert.ok(json !== undefined);
  const parsed = /** @type {unknown} */ (JSON.parse(json));
  assert.ok(Array.isArray(parsed));
  return parsed.map(
    /** @param {unknown} entry */ (entry) => {
      assert.ok(isRecord(entry));
      return entry;
    },
  );
}

/**
 * Reads a single server's entry from /zai-mcp-status.
 * @param {NativeSession} session
 * @param {readonly string[]} notifications
 * @param {string} [id]
 * @returns {Promise<Readonly<Record<string, unknown>>>}
 */
export async function readServerStatus(session, notifications, id = "search") {
  const entries = await readStatusEntries(session, notifications);
  const entry = entries.find((value) => value["id"] === id);
  assert.ok(entry !== undefined);
  return entry;
}
