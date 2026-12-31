import assert from "node:assert/strict";
import { once } from "node:events";
import fs, {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as nodeTest } from "node:test";
import { setImmediate } from "node:timers/promises";
import { InMemoryModelsStore, validateToolArguments } from "@earendil-works/pi-ai";
import {
  DefaultResourceLoader,
  ModelRegistry,
  ModelRuntime,
  SettingsManager,
  initTheme,
} from "@earendil-works/pi-coding-agent";
import {
  CallToolRequestSchema,
  InitializeRequestSchema,
  JSONRPCRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { getServiceAuth, hasApiKeySource } from "../src/auth.ts";
import { closeServer } from "../src/connections.ts";
import { getActiveServers } from "../src/runtime-state.ts";
import { isRecord } from "../src/tools.ts";
import { isolateEnv } from "./helpers/env.mjs";
import {
  createNativeFixture,
  createSessionBinder,
  invokeTool,
  openBoundSession,
  PACKAGE_ROOT,
  readServerStatus,
  readStatusEntries,
  textContent,
} from "./helpers/native-harness.mjs";

const SEARCH_KEY = "synthetic-fixture-search.token+1";
const RAW_SEARCH_KEY = ` \tbEaReR\t${SEARCH_KEY} \t`;
const FALLBACK_KEY = "synthetic-fixture-fallback";
const RAW_FALLBACK_KEY = ` Bearer\t${FALLBACK_KEY} `;
const CREDENTIAL_ECHO = `${RAW_SEARCH_KEY} / ${SEARCH_KEY} / ${JSON.stringify(RAW_SEARCH_KEY)} / ${RAW_FALLBACK_KEY} / ${FALLBACK_KEY}`;
const MIRRORED_RESULT = { body: "a".repeat(28_000), source: "fixture" };
const MIRRORED_TEXT = `  ${JSON.stringify({
  source: MIRRORED_RESULT.source,
  body: MIRRORED_RESULT.body,
})}`;

/** @typedef {import("node:http").IncomingMessage} FixtureRequest */
/** @typedef {import("node:http").ServerResponse} FixtureResponse */
/** @typedef {import("@modelcontextprotocol/sdk/types.js").CallToolRequest["params"]} CallParams */
/** @typedef {Readonly<{auth: string | undefined; path: string | undefined; sessionId: string; params: Readonly<Pick<CallParams, "name"> & {arguments?: Readonly<NonNullable<CallParams["arguments"]>> | undefined}>}>} HttpCall */
/** @typedef {Readonly<{calls: readonly HttpCall[]; urls: readonly string[]; initializations: () => number; terminations: () => number}>} HttpFixture */

/** @param {unknown} query */
function searchFixtureResult(query) {
  if (query === "large-output") {
    return {
      content: Array.from({ length: 160_000 }, () => ({
        type: "text",
        text: "private search result",
      })),
    };
  }
  switch (query) {
    case "spill-result":
      return { content: [{ type: "text", text: "private".repeat(10_000) }] };
    case "mirrored-result":
      return {
        content: [{ type: "text", text: MIRRORED_TEXT }],
        structuredContent: MIRRORED_RESULT,
      };
    case "distinct-result":
      return {
        content: [
          { type: "text", text: "Local search result" },
          { type: "text", text: '{"summary":"A separate JSON block"}' },
        ],
        structuredContent: { count: 1 },
      };
    case "fixture-error":
      return { isError: true, content: [{ type: "text", text: "Owned service failure" }] };
    case "large-error":
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `${CREDENTIAL_ECHO}${"private MCP error".repeat(6000)}${CREDENTIAL_ECHO}`,
          },
        ],
      };
    case "credential-echo":
      return { content: [{ type: "text", text: CREDENTIAL_ECHO }] };
    default:
      return { content: [{ type: "text", text: "Local search result" }] };
  }
}

/** @param {AsyncDisposableStack} cleanup */
async function startHttpMcpFixture(cleanup) {
  /** @type {HttpCall[]} */
  const calls = [];
  /** @type {string[]} */
  const urls = [];
  let initializations = 0;
  /** @type {FixtureRequest["headers"][]} */
  const deletions = [];

  /** @param {FixtureRequest} req @param {FixtureResponse} res */
  async function handle(req, res) {
    if (req.method === "DELETE") {
      deletions.push(req.headers);
      res.writeHead(200).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    for await (const chunk of req) {
      assert.ok(Buffer.isBuffer(chunk));
      chunks.push(chunk);
    }
    const rawMessage = /** @type {unknown} */ (JSON.parse(Buffer.concat(chunks).toString()));
    assert.ok(isRecord(rawMessage));
    if (rawMessage["id"] === undefined) {
      if (rawMessage["method"] === "notifications/initialized") {
        switch (req.headers.authorization) {
          case "Bearer synthetic-stalled-notification":
            return;
          case "Bearer synthetic-failed-notification":
            res.writeHead(500).end("Fixture refused initialized notification");
            return;
          case undefined:
          default:
            break;
        }
      }
      res.writeHead(202).end();
      return;
    }
    const message = JSONRPCRequestSchema.parse(rawMessage);
    let result;
    if (message.method === "initialize") {
      initializations += 1;
      if (req.headers.authorization === "Bearer synthetic-init-rejection") {
        res.writeHead(401).end(`fixture rejected ${req.headers.authorization}`);
        return;
      }
      const initialize = InitializeRequestSchema.parse(message);
      result = {
        protocolVersion: initialize.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fixture", version: "1" },
      };
    } else {
      const call = CallToolRequestSchema.parse(message);
      calls.push({
        auth: req.headers.authorization,
        path: req.url,
        sessionId: String(req.headers["mcp-session-id"]),
        params: call.params,
      });
      const query = call.params.arguments?.["search_query"];
      if (query === "stalled-call") {
        return;
      }
      if (query === "expired-session") {
        res.writeHead(404).end("Owned expired MCP session");
        return;
      }
      if (query === "http-error" || query === "large-http-error") {
        res
          .writeHead(500)
          .end(
            query === "http-error"
              ? `Owned HTTP failure: ${CREDENTIAL_ECHO}`
              : `${CREDENTIAL_ECHO}${"private HTTP error".repeat(6000)}${CREDENTIAL_ECHO}`,
          );
        return;
      }
      result = searchFixtureResult(query);
    }
    res.writeHead(200, {
      "content-type": "application/json",
      "mcp-session-id": `fixture-session-${initializations}`,
    });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  }

  const server = createHttpServer((req, res) => {
    handle(req, res).catch(
      /** @param {unknown} error */ (error) => {
        res.writeHead(500).end(error instanceof Error ? error.message : "Invalid fixture request");
      },
    );
  });
  cleanup.defer(() => {
    const closed = server[Symbol.asyncDispose]();
    server.closeAllConnections();
    return closed;
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  const originalFetch = globalThis.fetch;
  cleanup.defer(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (input, options) => {
    let url;
    if (typeof input === "string") {
      url = input;
    } else if ("url" in input) {
      url = input.url;
    } else {
      url = input.toString();
    }
    const target = new URL(url);
    assert.ok(target.hostname === "api.z.ai" || target.hostname === "open.bigmodel.cn");
    assert.match(target.pathname, /^\/api\/mcp\/(?:web_search_prime|web_reader|zread)\/mcp$/);
    urls.push(url);
    return originalFetch(`http://127.0.0.1:${address.port}${target.pathname}`, options);
  };
  return {
    calls,
    urls,
    deletions,
    initializations: () => initializations,
    terminations: () => deletions.length,
  };
}

/** @param {AsyncDisposableStack} cleanup @param {string} agentDir */
async function registryFor(cleanup, agentDir) {
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
    modelsStore: new InMemoryModelsStore(),
    allowModelNetwork: false,
  });
  cleanup.defer(() => runtime.dispose());
  return new ModelRegistry(runtime);
}

/** @param {string} value @param {readonly string[]} [secrets] */
function assertNoCredential(
  value,
  secrets = [SEARCH_KEY, RAW_SEARCH_KEY, FALLBACK_KEY, RAW_FALLBACK_KEY],
) {
  for (const secret of secrets) {
    assert.ok(!value.includes(secret) && !value.includes(JSON.stringify(secret).slice(1, -1)));
  }
}

nodeTest(
  "ModelRegistry resolves env precedence, China/custom Z.AI providers, and lazy !command auth",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const root = await mkdtemp(join(tmpdir(), "pi-zai-mcp-auth-"));
    cleanup.defer(() => rm(root, { recursive: true, force: true }));

    const zaiDir = join(root, "zai");
    await mkdir(zaiDir, { recursive: true });
    isolateEnv(cleanup, {
      Z_AI_API_KEY: undefined,
      ZAI_API_KEY: undefined,
      ZAI_CODING_CN_API_KEY: undefined,
      PI_CODING_AGENT_DIR: zaiDir,
    });
    await writeFile(
      join(zaiDir, "auth.json"),
      JSON.stringify({
        zai: { type: "api_key", key: "$ZAI_FROM_AUTH", env: { ZAI_FROM_AUTH: "stored-key" } },
      }),
      "utf8",
    );
    const zaiRegistry = await registryFor(cleanup, zaiDir);
    assert.deepEqual(await getServiceAuth(zaiRegistry), { key: "stored-key", platform: "ZAI" });
    process.env["Z_AI_API_KEY"] = " \t ";
    assert.deepEqual(await getServiceAuth(zaiRegistry), { key: "stored-key", platform: "ZAI" });
    process.env["ZAI_API_KEY"] = " \tbEaReR\tdummy-fallback-key ";
    assert.deepEqual(await getServiceAuth(zaiRegistry), {
      key: "dummy-fallback-key",
      platform: "ZAI",
    });
    process.env["Z_AI_API_KEY"] = "env-key";
    assert.deepEqual(await getServiceAuth(zaiRegistry), { key: "env-key", platform: "ZAI" });

    const cnDir = join(root, "cn");
    await mkdir(cnDir, { recursive: true });
    delete process.env["Z_AI_API_KEY"];
    delete process.env["ZAI_API_KEY"];
    process.env["PI_CODING_AGENT_DIR"] = cnDir;
    await writeFile(
      join(cnDir, "auth.json"),
      JSON.stringify({ "zai-coding-cn": { type: "api_key", key: "cn-stored-key" } }),
      "utf8",
    );
    const cnRegistry = await registryFor(cleanup, cnDir);
    assert.deepEqual(await getServiceAuth(cnRegistry), { key: "cn-stored-key", platform: "ZHIPU" });
    process.env["ZAI_CODING_CN_API_KEY"] = "cn-env-key";
    assert.deepEqual(await getServiceAuth(cnRegistry), { key: "cn-env-key", platform: "ZHIPU" });
    delete process.env["ZAI_CODING_CN_API_KEY"];

    const customDir = join(root, "custom");
    await mkdir(customDir, { recursive: true });
    process.env["PI_CODING_AGENT_DIR"] = customDir;
    await writeFile(
      join(customDir, "models.json"),
      JSON.stringify({
        providers: {
          "evil-zai-host": {
            baseUrl: "https://api.z.ai.evil/v1",
            api: "openai-completions",
            models: [{ id: "glm-5.2" }],
          },
          "my-zai-proxy": {
            baseUrl: "https://open.bigmodel.cn/api/paas/v4",
            api: "openai-completions",
            models: [{ id: "glm-5.2" }],
          },
          unrelated: {
            baseUrl: "https://api.example.com/v1",
            api: "openai-completions",
            models: [{ id: "gpt-4o" }],
          },
        },
      }),
      "utf8",
    );
    await writeFile(
      join(customDir, "auth.json"),
      JSON.stringify({
        "evil-zai-host": { type: "api_key", key: "evil-key" },
        "my-zai-proxy": { type: "api_key", key: "custom-zai-key" },
        unrelated: { type: "api_key", key: "not-zai" },
      }),
      "utf8",
    );
    const customRegistry = await registryFor(cleanup, customDir);
    assert.deepEqual(await getServiceAuth(customRegistry), {
      key: "custom-zai-key",
      platform: "ZHIPU",
    });

    const cmdDir = join(root, "cmd");
    await mkdir(cmdDir, { recursive: true });
    const marker = join(cmdDir, "command-ran");
    process.env["PI_CODING_AGENT_DIR"] = cmdDir;
    await writeFile(
      join(cmdDir, "auth.json"),
      JSON.stringify({
        zai: {
          type: "api_key",
          key: `!node -e ${JSON.stringify(`require("node:fs").appendFileSync(${JSON.stringify(marker)}, "x"); process.stdout.write("command-key")`)}`,
        },
      }),
      "utf8",
    );
    await assert.rejects(() => access(marker));
    const cmdRegistry = await registryFor(cleanup, cmdDir);
    const hostRefreshRuns = await readFile(marker, "utf8");
    assert.equal(hasApiKeySource(cmdRegistry), true);
    assert.equal(await readFile(marker, "utf8"), hostRefreshRuns);
    assert.deepEqual(await getServiceAuth(cmdRegistry), { key: "command-key", platform: "ZAI" });
    assert.deepEqual(await getServiceAuth(cmdRegistry), { key: "command-key", platform: "ZAI" });
    assert.equal(await readFile(marker, "utf8"), "x");
  },
);

nodeTest(
  "DefaultResourceLoader loads five split resources, enforces schemas, renders errors, and releases transports on reload/shutdown",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup);
    const http = await startHttpMcpFixture(cleanup);

    const loader = new DefaultResourceLoader({
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      settingsManager: SettingsManager.inMemory(),
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    await loader.reload();
    assert.deepEqual(loader.getExtensions().errors, []);
    assert.equal(loader.getExtensions().extensions.length, 5);
    for (const [resource, tool] of /** @type {const} */ ([
      ["search", "z_ai_search"],
      ["reader", "z_ai_reader"],
      ["zread", "z_ai_zread"],
      ["vision", "z_ai_vision"],
    ])) {
      const path = fileURLToPath(new URL(`../extensions/zai-mcp-${resource}.ts`, import.meta.url));
      const extension = loader.getExtensions().extensions.find((entry) => entry.path === path);
      assert.ok(extension !== undefined);
      assert.deepEqual([...extension.tools.keys()], [tool]);
    }

    const bound = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    const { session, notifications, errors } = bound;
    assert.equal(
      notifications.filter((text) => text.includes("No Z.ai API key found")).length,
      1,
      "split resources emit one native UI warning",
    );
    assert.deepEqual(session.getActiveToolNames().toSorted(), [
      "z_ai_reader",
      "z_ai_search",
      "z_ai_vision",
      "z_ai_zread",
    ]);
    for (const [name, args] of Object.entries({
      z_ai_search: { query: "schema test" },
      z_ai_reader: { url: "https://example.com" },
      z_ai_zread: { action: "get_repo_structure", repo_name: "owner/repo" },
      z_ai_vision: { action: "analyze_image", prompt: "schema test" },
    })) {
      const tool = session.extensionRunner.getToolDefinition(name);
      assert.ok(tool !== undefined);
      assert.throws(
        () =>
          validateToolArguments(tool, {
            type: "toolCall",
            id: name,
            name,
            arguments: { ...args, misspelled: true },
          }),
        /misspelled: unknown field/u,
      );
    }

    const initialStatus = await readStatusEntries(session, notifications);
    assert.deepEqual(
      initialStatus.map((entry) => entry["id"]),
      ["search", "reader", "zread", "vision"],
    );
    assert.ok(
      initialStatus.every(
        (entry) =>
          entry["connected"] === false &&
          entry["connectionStatus"] === "lazy_not_connected_until_first_use",
      ),
    );

    await assert.rejects(
      () => invokeTool(session, "z_ai_search", { query: "native contract" }),
      /Missing Z\.ai API key/,
    );
    assert.ok(
      getActiveServers(session.sessionManager).every((entry) => entry.connection === undefined),
    );

    process.env["Z_AI_API_KEY"] = RAW_SEARCH_KEY;
    process.env["ZAI_API_KEY"] = RAW_FALLBACK_KEY;
    const result = await invokeTool(session, "z_ai_search", { query: "native contract" });
    assert.equal(textContent(result), "Local search result");
    assert.deepEqual(result.structuredContent, {
      server: "search",
      tool: "web_search_prime",
      text: "Local search result",
      truncated: false,
    });
    assert.deepEqual(
      http.calls.map((call) => ({
        auth: call.auth,
        name: call.params.name,
        arguments: call.params.arguments,
      })),
      [
        {
          auth: `Bearer ${SEARCH_KEY}`,
          name: "web_search_prime",
          arguments: { search_query: "native contract", content_size: "high" },
        },
      ],
    );

    const connected = getActiveServers(session.sessionManager).find(
      (entry) => entry.id === "search",
    );
    assert.ok(connected !== undefined && connected.connection !== undefined);

    await assert.rejects(
      () => invokeTool(session, "z_ai_search", { query: "fixture-error" }),
      /Owned service failure/,
    );
    assert.equal(http.calls.length, 2, "failed MCP calls are never replayed");

    const search = session.extensionRunner.getToolDefinition("z_ai_search");
    assert.ok(search?.renderResult !== undefined);
    const failureView = search.renderResult(
      { content: [{ type: "text", text: "Owned service failure" }], details: undefined },
      { expanded: false, isPartial: false },
      session.extensionRunner.createContext().ui.theme,
      {
        args: { query: "fixture-error" },
        toolCallId: "search-error",
        state: undefined,
        lastComponent: undefined,
        cwd: process.cwd(),
        executionStarted: true,
        argsComplete: true,
        expanded: false,
        isPartial: false,
        showImages: false,
        isError: true,
        durationMs: undefined,
        outputPad: 1,
        keyText: () => "",
        keyHint: (_keybinding, description) => description,
        invalidate: () => {
          /* Static render assertion. */
        },
      },
    );
    assert.match(failureView.render(80).join("\n"), /failed/);

    await session.reload();
    assert.equal(http.terminations(), 1);
    assert.equal(connected.connection, undefined);
    assert.equal(getActiveServers(session.sessionManager).length, 4);

    await bound.close();
    assert.deepEqual(getActiveServers(session.sessionManager), []);
    assert.deepEqual(errors, []);
  },
);

nodeTest(
  "handshake failures and request timeouts retire the remote session without replay",
  async (t) => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, {
      Z_AI_API_KEY: "synthetic-failed-notification",
      Z_AI_MCP_TIMEOUT_MS: "500",
    });
    const http = await startHttpMcpFixture(cleanup);
    const { session } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    await t.test("stalled credential resolution", async (subtest) => {
      delete process.env["Z_AI_API_KEY"];
      /** @type {PromiseWithResolvers<undefined>} */
      const auth = Promise.withResolvers();
      const { modelRegistry } = session.extensionRunner.createContext();
      const lookup = subtest.mock.method(modelRegistry, "getProviderAuth", () => auth.promise);
      try {
        await assert.rejects(
          invokeTool(session, "z_ai_search", { query: "auth" }, AbortSignal.timeout(4_000)),
          /timed out/i,
        );
        assert.deepEqual(http.urls, []);
      } finally {
        auth.resolve(undefined);
      }
      // Drain the late resolution and any fallback lookup it starts before restoring the mock.
      await setImmediate();
      assert.deepEqual(
        lookup.mock.calls.map((call) => call.arguments[0]),
        ["zai"],
      );
    });
    await t.test("rejected notification", async () => {
      process.env["Z_AI_API_KEY"] = "synthetic-failed-notification";
      await assert.rejects(
        invokeTool(session, "z_ai_search", { query: "failed" }),
        /Fixture refused initialized notification/,
      );
      assert.equal(http.terminations(), 1);
      const [headers] = http.deletions;
      assert.equal(headers?.authorization, "Bearer synthetic-failed-notification");
      assert.equal(headers["mcp-session-id"], "fixture-session-1");
      assert.equal(typeof headers["mcp-protocol-version"], "string");
    });
    await t.test("stalled notification", async () => {
      const before = http.terminations();
      process.env["Z_AI_API_KEY"] = "synthetic-stalled-notification";
      await assert.rejects(
        invokeTool(session, "z_ai_search", { query: "stalled" }, AbortSignal.timeout(4_000)),
        /timed out/i,
      );
      assert.equal(http.terminations(), before + 1);
    });
    assert.equal(http.initializations(), 2);
    assert.deepEqual(http.calls, []);
    process.env["Z_AI_API_KEY"] = RAW_SEARCH_KEY;
    await assert.rejects(
      invokeTool(session, "z_ai_search", { query: "stalled-call" }, AbortSignal.timeout(4_000)),
      /timed out/i,
    );
    assert.equal(http.terminations(), 3);
    assert.equal(http.calls.length, 1);
  },
);

nodeTest(
  "cancellation or shutdown while formatting a large result or error leaves no spill",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
    await startHttpMcpFixture(cleanup);
    const { session } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    await invokeTool(session, "z_ai_search", { query: "connect" });
    const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "search");
    assert.ok(owner?.redact !== undefined);
    const { redact } = owner;
    const temp = join(fixture.root, "spills");
    await mkdir(temp);
    process.env["TMPDIR"] = temp;
    for (const mode of ["result", "error", "shutdown"]) {
      const query = mode === "error" ? "large-error" : "spill-result";
      const controller = new AbortController();
      /** @type {Promise<void> | undefined} */
      let shutdown;
      owner.redact = (text) => {
        if (text.includes("private")) {
          if (mode === "shutdown") {
            shutdown = closeServer(owner);
          } else {
            controller.abort();
          }
        }
        return redact(text);
      };
      const pending = invokeTool(session, "z_ai_search", { query }, controller.signal);
      const queue = owner.callQueue;
      await assert.rejects(pending, /cancelled/);
      await queue;
      await shutdown;
      owner.redact = redact;
      assert.deepEqual(await readdir(temp), []);
    }
  },
);

nodeTest("result and error formatting run after the per-server call lock is released", async () => {
  await using cleanup = new AsyncDisposableStack();
  const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
  await startHttpMcpFixture(cleanup);
  const { session } = await openBoundSession(cleanup, {
    cwd: fixture.root,
    agentDir: fixture.agentDir,
    additionalExtensionPaths: [PACKAGE_ROOT],
  });
  await invokeTool(session, "z_ai_search", { query: "connect" });
  const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "search");
  assert.ok(owner?.redact !== undefined);
  const { redact } = owner;
  /** @type {(Promise<void> | undefined)[]} */
  const queuesDuringFormatting = [];
  process.env["TMPDIR"] = fixture.root;
  owner.redact = (text) => {
    if (text.includes("private")) {
      queuesDuringFormatting.push(owner.callQueue);
    }
    return redact(text);
  };
  await invokeTool(session, "z_ai_search", { query: "spill-result" });
  await assert.rejects(
    invokeTool(session, "z_ai_search", { query: "large-error" }),
    /MCP tool reported an error/,
  );
  await assert.rejects(
    invokeTool(session, "z_ai_search", { query: "large-http-error" }),
    /output truncated/,
  );
  assert.deepEqual(queuesDuringFormatting, [undefined, undefined, undefined]);
});

nodeTest("cancelling the next running call preserves the preceding service failure", async () => {
  await using cleanup = new AsyncDisposableStack();
  const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
  await startHttpMcpFixture(cleanup);
  const { session, notifications } = await openBoundSession(cleanup, {
    cwd: fixture.root,
    agentDir: fixture.agentDir,
    additionalExtensionPaths: [PACKAGE_ROOT],
  });
  const controller = new AbortController();
  const failed = assert.rejects(
    invokeTool(session, "z_ai_search", { query: "fixture-error" }),
    /Owned service failure/,
  );
  const cancelled = assert.rejects(
    invokeTool(session, "z_ai_search", { query: "stalled-call" }, controller.signal, (update) => {
      if (update.content[0]?.text?.startsWith("Calling ") === true) {
        controller.abort();
      }
    }),
    /cancelled while running/,
  );
  await Promise.all([failed, cancelled]);
  const { lastError } = await readServerStatus(session, notifications);
  assert.ok(typeof lastError === "string");
  assert.match(lastError, /Owned service failure/);
});

nodeTest(
  "cancellation during error bounding cannot suppress an earlier successful spill",
  async (t) => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
    await startHttpMcpFixture(cleanup);
    const { session, notifications } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    await assert.rejects(
      invokeTool(session, "z_ai_search", { query: "fixture-error" }),
      /Owned service failure/,
    );
    const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "search");
    assert.ok(owner?.redact !== undefined);
    const { redact } = owner;
    const controller = new AbortController();
    owner.redact = (text) => {
      if (text.includes("private MCP error")) {
        controller.abort();
      }
      return redact(text);
    };
    process.env["TMPDIR"] = fixture.root;
    /** @type {PromiseWithResolvers<void>} */
    const resume = Promise.withResolvers();
    const makeTemp = fs.mkdtemp;
    const delayed = t.mock.method(fs, "mkdtemp", async (/** @type {string} */ prefix) => {
      await resume.promise;
      return makeTemp(prefix);
    });
    syncBuiltinESMExports();
    const success = invokeTool(session, "z_ai_search", { query: "spill-result" });
    try {
      await assert.rejects(
        invokeTool(session, "z_ai_search", { query: "large-error" }, controller.signal),
        /cancelled/,
      );
      assert.equal(delayed.mock.callCount(), 1);
    } finally {
      delayed.mock.restore();
      syncBuiltinESMExports();
      resume.resolve();
      await success;
    }
    assert.equal((await readServerStatus(session, notifications))["lastError"], undefined);
  },
);

nodeTest(
  "closed and expired HTTP MCP sessions recover only on the next explicit call without replay",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
    const http = await startHttpMcpFixture(cleanup);
    const { session, notifications, errors } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });

    await assert.rejects(
      () => invokeTool(session, "z_ai_search", { query: "fixture-error" }),
      /Owned service failure/,
    );
    const failed = await readServerStatus(session, notifications);
    assert.equal(failed["connected"], true);
    assert.ok(typeof failed["lastError"] === "string");
    assert.match(failed["lastError"], /Owned service failure/);

    await invokeTool(session, "z_ai_search", { query: "after-service-error" });
    assert.equal((await readServerStatus(session, notifications))["lastError"], undefined);

    const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "search");
    assert.ok(owner?.connection !== undefined);
    await owner.connection.client.close();
    const closed = await readServerStatus(session, notifications);
    assert.equal(closed["connected"], false);
    assert.equal(closed["connectionStatus"], "disconnected");

    const before = http.initializations();
    await invokeTool(session, "z_ai_search", { query: "after-close" });
    assert.equal(http.initializations(), before + 1);
    assert.equal((await readServerStatus(session, notifications))["connected"], true);

    const previousSession = http.calls.at(-1)?.sessionId;
    const previousCalls = http.calls.length;
    await assert.rejects(
      () => invokeTool(session, "z_ai_search", { query: "expired-session" }),
      /404|expired/,
    );
    assert.equal(http.calls.length, previousCalls + 1);
    const expired = await readServerStatus(session, notifications);
    assert.equal(expired["connectionStatus"], "disconnected");
    assert.equal(expired["connected"], false);

    await invokeTool(session, "z_ai_search", { query: "after-expiry" });
    assert.equal(http.initializations(), before + 2);
    assert.notEqual(http.calls.at(-1)?.sessionId, previousSession);
    assert.equal((await readServerStatus(session, notifications))["lastError"], undefined);
    assert.deepEqual(errors, []);
  },
);

nodeTest(
  "HTTP credentials validate pre-transport, redact across errors and spills, and preserve mirrored vs large outputs",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, {
      Z_AI_API_KEY: RAW_SEARCH_KEY,
      ZAI_API_KEY: RAW_FALLBACK_KEY,
    });
    const http = await startHttpMcpFixture(cleanup);
    const { session, notifications, errors } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });

    const mirrored = await invokeTool(session, "z_ai_search", { query: "mirrored-result" });
    assert.ok(isRecord(mirrored.structuredContent));
    assert.equal(mirrored.structuredContent["truncated"], false);
    assert.equal(mirrored.structuredContent["file"], undefined);
    assert.equal(textContent(mirrored), MIRRORED_TEXT);

    const distinct = await invokeTool(session, "z_ai_search", { query: "distinct-result" });
    assert.equal(
      textContent(distinct),
      'Local search result\n\n{"summary":"A separate JSON block"}\n\nStructured content:\n{\n  "count": 1\n}',
    );

    if (process.platform !== "win32") {
      await using sharedCleanup = new AsyncDisposableStack();
      const sharedTemp = await mkdtemp(join(tmpdir(), "zai-mcp-shared-"));
      sharedCleanup.defer(() => rm(sharedTemp, { recursive: true, force: true }));
      await chmod(sharedTemp, 0o777);
      const previousUmask = process.umask(0o022);
      sharedCleanup.defer(() => {
        process.umask(previousUmask);
      });
      isolateEnv(sharedCleanup, { TMPDIR: sharedTemp });
      const large = await invokeTool(session, "z_ai_search", { query: "large-output" });
      assert.ok(isRecord(large.structuredContent));
      assert.equal(large.structuredContent["truncated"], true);
      const file = large.structuredContent["file"];
      assert.ok(typeof file === "string");
      assert.equal(
        await readFile(file, "utf8"),
        "private search result" + "\n\nprivate search result".repeat(159_999),
      );
      assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
    }

    const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "search");
    assert.ok(owner?.connection !== undefined);
    await assert.rejects(
      () => invokeTool(session, "z_ai_search", { query: "http-error" }),
      (error) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Owned HTTP failure.*\[redacted\]/u);
        assertNoCredential(error.stack ?? error.message);
        return true;
      },
    );
    assertNoCredential(JSON.stringify(await readServerStatus(session, notifications)));

    const echoed = await invokeTool(session, "z_ai_search", { query: "credential-echo" });
    assert.match(textContent(echoed), /\[redacted\]/u);
    assertNoCredential(JSON.stringify(echoed));

    for (const scenario of [
      { query: "large-error", full: "private MCP error".repeat(6000) },
      { query: "large-http-error", full: "private HTTP error".repeat(6000) },
    ]) {
      /** @type {Error | undefined} */
      let failure;
      const rejected = assert.rejects(
        () => invokeTool(session, "z_ai_search", { query: scenario.query }),
        (error) => {
          assert.ok(error instanceof Error);
          failure = error;
          return true;
        },
      );
      const recovered = invokeTool(session, "z_ai_search", { query: "after-large-failure" });
      await Promise.all([rejected, recovered]);
      assert.equal(owner.lastError, undefined);
      assert.ok(failure !== undefined);
      assertNoCredential(failure.stack ?? failure.message);
      assert.ok(Buffer.byteLength(failure.message) < 52_000);
      if (process.platform !== "win32") {
        const file = /Full output saved to: ([^\]]+)\]/.exec(failure.message)?.[1];
        assert.ok(file !== undefined);
        try {
          const spilled = await readFile(file, "utf8");
          assert.ok(spilled.includes(scenario.full) && spilled.endsWith("[redacted]"));
          assertNoCredential(spilled);
          assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
          assert.equal((await stat(file)).mode & 0o777, 0o600);
        } finally {
          await rm(dirname(file), { recursive: true, force: true });
        }
      }
    }

    await session.reload();
    const context = session.extensionRunner.createToolContext("fixture-parent", undefined);
    const { state } = session.agent;
    const previousMessages = state.messages;
    state.messages = [
      ...previousMessages,
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "fixture-parent", name: "fixture", arguments: {} }],
        api: "openai-completions",
        provider: "openai",
        model: "offline-fixture",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "toolUse",
        timestamp: Date.now(),
      },
    ];
    const before = http.urls.length;
    const invalidMessage =
      "Invalid Z.AI API key format in Z_AI_API_KEY; check credential for whitespace or control characters.";
    try {
      for (const [raw, ...secrets] of [
        ["Bearer"],
        ["Bearer Bearer synthetic-repeated-scheme", "synthetic-repeated-scheme"],
        ["dummy\nsecret"],
        ["Bearer \nsynthetic-invalid-separator", "synthetic-invalid-separator"],
        ["synthetic-not-a-token:1"],
      ]) {
        assert.ok(raw !== undefined);
        process.env["Z_AI_API_KEY"] = raw;
        const bad = await context.executeTool("z_ai_search", { query: "invalid credentials" });
        assert.equal(bad.isError, true);
        assert.equal(textContent(bad.result), invalidMessage);
        assertNoCredential(JSON.stringify(bad), [raw, ...secrets]);
        const status = await readServerStatus(session, notifications);
        assert.equal(status["lastError"], invalidMessage);
        assertNoCredential(JSON.stringify(status), [raw, ...secrets]);
      }
      assert.equal(http.urls.length, before);

      const rejectedKey = "synthetic-init-rejection";
      process.env["Z_AI_API_KEY"] = `Bearer\t${rejectedKey}`;
      const initFailed = await context.executeTool("z_ai_search", {
        query: "initialize rejection",
      });
      assert.equal(initFailed.isError, true);
      assert.match(textContent(initFailed.result), /fixture rejected Bearer \[redacted\]/u);
      assertNoCredential(JSON.stringify(initFailed), [rejectedKey]);
      const initStatus = await readServerStatus(session, notifications);
      assert.equal(initStatus["connectionStatus"], "failed");
      assertNoCredential(JSON.stringify(initStatus), [rejectedKey]);
    } finally {
      state.messages = previousMessages;
    }
    assert.deepEqual(errors, []);
  },
);

nodeTest(
  "BigModel credentials route search, reader, and zread and shutdown stays on loopback",
  async (t) => {
    const fetchLoopback = globalThis.fetch;
    /** @type {string[]} */
    const unroutedMethods = [];
    /** @type {typeof fetch} */
    const rejectExternal = (input, options) => {
      if (typeof input === "string" && input.startsWith("http://127.0.0.1:")) {
        return fetchLoopback(input, options);
      }
      unroutedMethods.push(options?.method ?? "GET");
      return Promise.resolve(new Response(null, { status: 403 }));
    };
    t.mock.method(globalThis, "fetch", rejectExternal);
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, {
      ZAI_CODING_CN_API_KEY: "  bEaReR   synthetic-cn-credential  ",
    });
    const http = await startHttpMcpFixture(cleanup);
    const { session, errors } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });

    await invokeTool(session, "z_ai_search", { query: "CN fixture" });
    await invokeTool(session, "z_ai_reader", { url: "https://public.example.invalid/fixture" });
    await invokeTool(session, "z_ai_zread", {
      action: "read_file",
      repo_name: "public/fixture",
      file_path: "README.md",
    });

    assert.deepEqual([...new Set(http.urls)].toSorted(), [
      "https://open.bigmodel.cn/api/mcp/web_reader/mcp",
      "https://open.bigmodel.cn/api/mcp/web_search_prime/mcp",
      "https://open.bigmodel.cn/api/mcp/zread/mcp",
    ]);
    assert.ok(http.calls.every((call) => call.auth === "Bearer synthetic-cn-credential"));
    await cleanup.disposeAsync();
    assert.deepEqual(unroutedMethods, [], "teardown must keep vendor requests on loopback");
    assert.equal(http.deletions.length, 3);
    assert.deepEqual(
      new Set(http.deletions.map((headers) => headers["mcp-session-id"])),
      new Set(http.calls.map((call) => call.sessionId)),
    );
    assert.deepEqual(errors, []);
  },
);

nodeTest(
  "a shared extension can bind a live server after its last session shuts down",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
    const http = await startHttpMcpFixture(cleanup);
    const bind = await createSessionBinder(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    const first = await bind();
    await invokeTool(first.session, "z_ai_search", { query: "first" });
    await first.close();
    const second = await bind();
    const result = await invokeTool(second.session, "z_ai_search", { query: "second" });
    assert.equal(textContent(result), "Local search result");
    assert.equal(http.initializations(), 2);
    await second.close();
    assert.equal(http.terminations(), 2);
  },
);

nodeTest(
  "concurrent sessions, trusted project overrides, and shared services isolate status and error notifications",
  async () => {
    initTheme("dark", false);
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup);
    const http = await startHttpMcpFixture(cleanup);

    const first = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    const second = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    assert.equal(
      first.notifications.filter((text) => text.includes("No Z.ai API key found")).length,
      1,
    );
    assert.equal(
      second.notifications.filter((text) => text.includes("No Z.ai API key found")).length,
      1,
    );

    process.env["Z_AI_API_KEY"] = "local-fixture-key";
    await invokeTool(first.session, "z_ai_search", { query: "session-a-only" });
    assert.equal(
      (await readServerStatus(first.session, first.notifications, "search"))["connected"],
      true,
    );
    assert.equal(
      (await readServerStatus(second.session, second.notifications, "search"))["connected"],
      false,
    );
    await first.close();
    assert.deepEqual(
      (await readStatusEntries(second.session, second.notifications)).map((entry) => entry["id"]),
      ["search", "reader", "zread", "vision"],
    );
    await second.close();

    const projectDir = join(fixture.root, "project");
    await mkdir(join(projectDir, ".pi"), { recursive: true });
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [PACKAGE_ROOT] }),
    );
    await writeFile(
      join(projectDir, ".pi", "settings.json"),
      JSON.stringify({
        packages: [{ source: PACKAGE_ROOT, extensions: ["!extensions/zai-mcp-vision.ts"] }],
      }),
    );
    const filtered = await openBoundSession(cleanup, {
      cwd: projectDir,
      agentDir: fixture.agentDir,
      useFileSettings: true,
      resolveProjectTrust: async () => true,
    });
    assert.deepEqual(filtered.session.getActiveToolNames().toSorted(), [
      "z_ai_reader",
      "z_ai_search",
      "z_ai_zread",
    ]);
    assert.deepEqual(
      (await readStatusEntries(filtered.session, filtered.notifications)).map(
        (entry) => entry["id"],
      ),
      ["search", "reader", "zread"],
    );
    await filtered.close();

    const bindSharedSession = await createSessionBinder(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    const terminationsBefore = http.terminations();
    const sharedFirst = await bindSharedSession();
    await assert.rejects(
      () => invokeTool(sharedFirst.session, "z_ai_search", { query: "fixture-error" }),
      /Owned service failure/,
    );
    const sharedSecond = await bindSharedSession();
    assert.deepEqual(
      sharedSecond.notifications,
      [],
      "binding a new session to shared services never leaks a stale startup error toast",
    );
    const secondStatus = await readServerStatus(sharedSecond.session, sharedSecond.notifications);
    assert.equal(secondStatus["connected"], false);
    assert.equal(secondStatus["lastError"], undefined);
    await sharedFirst.close();
    assert.deepEqual(getActiveServers(sharedFirst.session.sessionManager), []);
    assert.equal(http.terminations(), terminationsBefore + 1);
    const afterFirstClose = await invokeTool(sharedSecond.session, "z_ai_search", {
      query: "after-first-shutdown",
    });
    assert.equal(textContent(afterFirstClose), "Local search result");
    await sharedSecond.close();
    assert.deepEqual(getActiveServers(sharedSecond.session.sessionManager), []);
    assert.equal(http.terminations(), terminationsBefore + 2);
    assert.deepEqual(first.errors, []);
    assert.deepEqual(second.errors, []);
    assert.deepEqual(filtered.errors, []);
    assert.deepEqual(sharedFirst.errors, []);
    assert.deepEqual(sharedSecond.errors, []);
  },
);
