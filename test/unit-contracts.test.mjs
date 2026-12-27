import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { DEFAULT_MAX_BYTES } from "@earendil-works/pi-coding-agent";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import zaiMcpReader from "../extensions/zai-mcp-reader.ts";
import zaiMcpSearch from "../extensions/zai-mcp-search.ts";
import zaiMcpStatus from "../extensions/zai-mcp-status.ts";
import zaiMcpVision from "../extensions/zai-mcp-vision.ts";
import zaiMcpZread from "../extensions/zai-mcp-zread.ts";
import { closeServer, connectWith, runExclusive } from "../src/connections.ts";
import { summarizeMcpResult, truncateForTool } from "../src/output.ts";
import { createServer, httpServerUrl, visionCompletionsUrl } from "../src/servers.ts";
import {
  isRecord,
  renderCuratedResult,
  searchArgs,
  stringValue,
  visionArgs,
  zreadArgs,
} from "../src/tools.ts";
import { isolateEnv } from "./helpers/env.mjs";

/** @typedef {import("@earendil-works/pi-coding-agent").ToolDefinition<import("typebox").TSchema, import("../src/register-tool.ts").CuratedDetails, unknown>} NativeTool */
/** @typedef {Readonly<Pick<NativeTool, "name" | "promptSnippet">> & {readonly promptGuidelines?: readonly string[]}} RegisteredTool */
/** @typedef {import("../src/register-tool.ts").StatusCommand} StatusCommand */

function loadEntrypoints() {
  /** @type {RegisteredTool[]} */
  const tools = [];
  /** @type {Map<string, StatusCommand>} */
  const commands = new Map();
  /** @type {((event: unknown, ctx: import("../src/register-tool.ts").SessionLifecycleContext) => Promise<void> | void)[]} */
  const sessionStartHandlers = [];
  const pi = {
    /** @param {RegisteredTool} tool */
    registerTool: (tool) => {
      tools.push(tool);
    },
    /** @param {string} name @param {StatusCommand} command */
    registerCommand: (name, command) => {
      commands.set(name, command);
    },
    /**
     * @param {"session_start" | "session_shutdown"} event
     * @param {(event: unknown, ctx: import("../src/register-tool.ts").SessionLifecycleContext) => Promise<void> | void} handler
     */
    on: (event, handler) => {
      if (event === "session_start") {
        sessionStartHandlers.push(handler);
      }
      return () => {
        /* Unsubscription is covered by host lifecycle tests. */
      };
    },
  };
  for (const extension of [zaiMcpSearch, zaiMcpReader, zaiMcpZread, zaiMcpVision, zaiMcpStatus]) {
    extension(pi);
  }
  return { tools, commands, sessionStartHandlers };
}

await test("package manifest does not restrict installation by OS", async () => {
  /** @type {unknown} */
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(isRecord(manifest));
  assert.equal(manifest.os, undefined);
});

await test("extension startup defers loading MCP client modules until a connection is created", async () => {
  const moduleUrl = new URL("../src/index.ts", import.meta.url).href;
  const probe = `
import { registerHooks } from "node:module";
const resolved = [];
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@modelcontextprotocol/client")) resolved.push(specifier);
    return nextResolve(specifier, context);
  },
});
await import(process.argv[1]);
process.stdout.write(JSON.stringify({ resolved }));
`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", probe, moduleUrl], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { resolved: [] });
});

await test("split entrypoints declare self-identifying prompt guidance and route status output by mode", async (t) => {
  isolateEnv(t, { Z_AI_API_KEY: "unit-test-key" });
  const loaded = loadEntrypoints();
  assert.deepEqual(
    loaded.tools.map((tool) => tool.name),
    ["z_ai_search", "z_ai_reader", "z_ai_zread", "z_ai_vision"],
  );
  for (const tool of loaded.tools) {
    assert.ok(
      tool.promptSnippet !== undefined && tool.promptSnippet.length > 0,
      `${tool.name} declares prompt routing metadata`,
    );
    assert.ok(
      tool.promptGuidelines !== undefined &&
        tool.promptGuidelines.every((guideline) => guideline.includes(tool.name)),
      `${tool.name} names itself in every prompt guideline`,
    );
  }

  const sessionManager = {};
  const emptyRegistry = {
    getAll: () => [],
    getProviderAuthStatus: () => ({ configured: true }),
    getProviderAuth: () => Promise.resolve(undefined),
  };
  await Promise.all(
    loaded.sessionStartHandlers.map((handler) =>
      Promise.resolve(
        handler(
          { type: "session_start" },
          {
            hasUI: false,
            modelRegistry: emptyRegistry,
            sessionManager,
            ui: { notify: () => assert.fail("notify should not run without UI") },
          },
        ),
      ),
    ),
  );

  const command = loaded.commands.get("zai-mcp-status");
  assert.ok(command !== undefined);

  /** @type {{message: string; type?: string | undefined}} */
  let uiNotice = { message: "" };
  await command.handler("", {
    hasUI: true,
    mode: "rpc",
    sessionManager,
    ui: {
      notify: (message, type) => {
        uiNotice = { message, type };
      },
    },
  });
  assert.equal(uiNotice.type, "info");
  assert.match(uiNotice.message, /lazy_not_connected_until_first_use/);

  /** @type {string[]} */
  const stderrChunks = [];
  const stderrMock = t.mock.method(
    process.stderr,
    "write",
    /** @param {string | Readonly<Pick<Uint8Array, "toString">>} chunk */ (chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    },
  );
  await command.handler("", {
    hasUI: false,
    mode: "json",
    sessionManager,
    ui: { notify: () => assert.fail("notify should not run in json mode") },
  });
  stderrMock.mock.restore();
  assert.match(stderrChunks.join(""), /Z\.ai Web Search/);

  /** @type {string[]} */
  const stdoutChunks = [];
  const stdoutMock = t.mock.method(
    process.stdout,
    "write",
    /** @param {string | Readonly<Pick<Uint8Array, "toString">>} chunk */ (chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    },
  );
  await command.handler("", {
    hasUI: false,
    mode: "print",
    sessionManager,
    ui: { notify: () => assert.fail("notify should not run in print mode") },
  });
  stdoutMock.mock.restore();
  assert.match(stdoutChunks.join(""), /Z\.ai Web Search/);
});

await test("stringValue always produces text for non-JSON values", () => {
  const object = {};
  Object.assign(object, { self: object });
  assert.equal(stringValue(object, "fallback"), "fallback");
  assert.equal(stringValue(123n), "123");
  assert.equal(stringValue(Symbol("key"), "fallback"), "fallback");
  assert.equal(stringValue(String, "fallback"), "fallback");
});

await test("argument builders shape search, zread, and vision inputs and reject unknown actions", async (t) => {
  assert.deepEqual(searchArgs({ query: "current pi docs", content_size: "medium" }), {
    search_query: "current pi docs",
    search_domain_filter: undefined,
    search_recency_filter: undefined,
    content_size: "medium",
    location: undefined,
  });
  assert.equal(searchArgs({ query: "defaults" }).content_size, "high");

  assert.deepEqual(zreadArgs({ action: "read_file", repo_name: "owner/repo", file_path: "a.ts" }), {
    repo_name: "owner/repo",
    file_path: "a.ts",
  });
  assert.throws(
    () => zreadArgs({ action: "unknown", repo_name: "owner/repo" }),
    /Unsupported Zread action 'unknown'\./,
  );

  const cwd = await mkdtemp(join(tmpdir(), "zai-mcp-vision-paths-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await Promise.all([
    mkdir(join(cwd, "@captures"), { recursive: true }),
    mkdir(join(cwd, "captures"), { recursive: true }),
    mkdir(join(cwd, "screenshots"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(cwd, "@captures/error.png"), "literal"),
    writeFile(join(cwd, "captures/error.png"), "stripped"),
    writeFile(join(cwd, "screenshots/app.png"), "legacy"),
    writeFile(join(cwd, "expected.png"), "expected"),
    writeFile(join(cwd, "actual.png"), "actual"),
    writeFile(join(cwd, "demo.mp4"), "video"),
  ]);

  assert.deepEqual(
    visionArgs({ action: "analyze_image", image_source: "@captures/error.png", prompt: "p" }, cwd),
    { image_source: join(cwd, "@captures/error.png"), prompt: "p" },
  );
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const lockedDir = join(cwd, "@locked");
    await mkdir(lockedDir, { recursive: true });
    await mkdir(join(cwd, "locked"), { recursive: true });
    await writeFile(join(cwd, "locked/error.png"), "unrelated");
    await chmod(lockedDir, 0o000);
    try {
      assert.throws(
        () =>
          visionArgs(
            { action: "analyze_image", image_source: "@locked/error.png", prompt: "p" },
            cwd,
          ),
        /EACCES/,
      );
    } finally {
      await chmod(lockedDir, 0o700);
    }
  }
  assert.deepEqual(
    visionArgs({ action: "analyze_image", image_source: "@screenshots/app.png", prompt: "p" }, cwd),
    { image_source: join(cwd, "screenshots/app.png"), prompt: "p" },
  );
  assert.deepEqual(
    visionArgs({ action: "analyze_image", image_source: "@missing/error.png", prompt: "p" }, cwd),
    { image_source: join(cwd, "@missing/error.png"), prompt: "p" },
  );
  assert.deepEqual(visionArgs({ action: "analyze_image", image_source: "@", prompt: "p" }, cwd), {
    image_source: join(cwd, "@"),
    prompt: "p",
  });
  assert.deepEqual(
    visionArgs(
      {
        action: "ui_diff_check",
        expected_image_source: "@expected.png",
        actual_image_source: "@actual.png",
        prompt: "compare",
      },
      cwd,
    ),
    {
      expected_image_source: join(cwd, "expected.png"),
      actual_image_source: join(cwd, "actual.png"),
      prompt: "compare",
    },
  );
  assert.deepEqual(
    visionArgs({ action: "analyze_video", video_source: "@demo.mp4", prompt: "summarize" }, cwd),
    { video_source: join(cwd, "demo.mp4"), prompt: "summarize" },
  );
  assert.deepEqual(
    visionArgs(
      {
        action: "analyze_image",
        image_source: "HTTPS://public.example.invalid/fixture.png",
        prompt: "preserve url",
      },
      cwd,
    ),
    { image_source: "HTTPS://public.example.invalid/fixture.png", prompt: "preserve url" },
  );
  assert.deepEqual(
    visionArgs(
      {
        action: "analyze_image",
        image_source: "@HTTPS://public.example.invalid/fixture.png",
        prompt: "preserve legacy prefixed url",
      },
      cwd,
    ),
    {
      image_source: "HTTPS://public.example.invalid/fixture.png",
      prompt: "preserve legacy prefixed url",
    },
  );
  assert.throws(
    () => visionArgs({ action: "bogus_action", prompt: "no image_source needed to fail" }, cwd),
    /Unsupported vision action 'bogus_action'\./,
  );

  const partial = renderCuratedResult(
    { content: [], details: { server: "vision", tool: "analyze_video", progress: "Working..." } },
    { isPartial: true },
    { fg: (_color, text) => text },
    { isError: false, keyHint: (_key, desc) => desc },
  );
  assert.equal(
    partial
      .render(80)
      .map((line) => line.trimEnd())
      .join("\n"),
    "running vision/analyze_video\nWorking...",
  );
});

/** @param {string} input @param {string} expectedPreview @param {number} mask */
async function assertPrivatePosixSpill(input, expectedPreview, mask) {
  const previousMask = process.umask(mask);
  try {
    const posix = await truncateForTool(input);
    const file = posix.details.file;
    assert.ok(file !== undefined);
    try {
      assert.ok(posix.content.startsWith(`${expectedPreview}\n\n`));
      assert.match(posix.content, /byte preview.*Full output saved to:/u);
      assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      assert.equal(await readFile(file, "utf8"), input);
    } finally {
      await rm(dirname(file), { recursive: true, force: true });
    }
  } finally {
    process.umask(previousMask);
  }
}

await test("truncateForTool and summarizeMcpResult handle Windows previews, UTF-8 byte splits, and mirrored JSON", async (t) => {
  const small = await truncateForTool("small");
  assert.equal(small.content, "small");
  assert.deepEqual(small.details, { truncated: false });

  const sharedTemp = await mkdtemp(join(tmpdir(), "zai-mcp-windows-spill-test-"));
  t.after(() => rm(sharedTemp, { recursive: true, force: true }));
  isolateEnv(t, { TEMP: sharedTemp, TMP: sharedTemp, TMPDIR: sharedTemp });

  const marker = "full-output-tail";
  const withheld = await truncateForTool("long response\n".repeat(10_000) + marker, {
    platform: "win32",
  });
  assert.deepEqual(withheld.details, { truncated: true });
  assert.match(withheld.content, /Full output is not saved to disk on Windows/u);
  assert.ok(!withheld.content.includes(marker));
  assert.deepEqual(await readdir(sharedTemp), []);

  const multibyte = `é${"🦊".repeat(17_000)}`;
  const winByte = await truncateForTool(multibyte, { platform: "win32" });
  const preview = winByte.content.split("\n\n")[0];
  assert.ok(preview !== undefined && multibyte.startsWith(preview));
  assert.ok(Buffer.byteLength(preview) <= DEFAULT_MAX_BYTES);
  assert.ok(Buffer.byteLength(preview) >= DEFAULT_MAX_BYTES - 3);
  if (process.platform !== "win32") {
    await assertPrivatePosixSpill(multibyte, preview, 0o000);
    await assertPrivatePosixSpill(multibyte, preview, 0o077);
  }

  const mirrored = summarizeMcpResult({
    content: [{ type: "text", text: '  {"b":2,"a":1}' }],
    structuredContent: { a: 1, b: 2 },
  });
  assert.equal(mirrored, '  {"b":2,"a":1}');
  const distinct = summarizeMcpResult({
    content: [{ type: "text", text: "summary" }],
    structuredContent: { count: 1 },
  });
  assert.match(distinct, /Structured content:\n\{\n  "count": 1\n\}/);
});

await test("cancellation during spill creation removes the entire temporary directory", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "zai-abort-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  isolateEnv(t, { TMPDIR: temp });
  const controller = new AbortController();
  const pending = truncateForTool("x".repeat(DEFAULT_MAX_BYTES + 1), {
    platform: "linux",
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(pending, /abort|cancelled/i);
  assert.deepEqual(await readdir(temp), []);
});

await test("vision server config and isolated fetch adapter resolve routes, model settings, and reasoning effort", (t) => {
  isolateEnv(t, {
    ANTHROPIC_AUTH_TOKEN: "unrelated-secret",
    OPENAI_API_KEY: "other-secret",
    NODE_OPTIONS: "--no-warnings",
    Z_AI_VISION_MODEL: undefined,
    Z_AI_VISION_MODEL_TEMPERATURE: undefined,
    Z_AI_VISION_MODEL_TOP_P: undefined,
    Z_AI_VISION_REASONING_EFFORT: undefined,
    Z_AI_MODE: undefined,
    PLATFORM_MODE: undefined,
    Z_AI_BASE_URL: undefined,
  });

  const vision = createServer("vision");
  assert.equal(vision.kind, "stdio");
  const [flag, preload, entry] = vision.args;
  assert.equal(flag, "--import");
  assert.equal(preload, new URL("../src/vision-fetch.mjs", import.meta.url).href);
  assert.match(preload, /^file:\/\//u);
  assert.ok(entry !== undefined && isAbsolute(entry));
  assert.equal(vision.env.Z_AI_VISION_MODEL_TEMPERATURE, "1");
  assert.equal(vision.env.Z_AI_VISION_MODEL_TOP_P, "0.95");
  assert.equal(vision.env.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(vision.env.OPENAI_API_KEY, undefined);
  assert.equal(vision.env.NODE_OPTIONS, undefined);

  assert.equal(httpServerUrl("search", "ZAI"), "https://api.z.ai/api/mcp/web_search_prime/mcp");
  assert.equal(httpServerUrl("zread", "ZHIPU"), "https://open.bigmodel.cn/api/mcp/zread/mcp");
  assert.equal(visionCompletionsUrl({}, "ZAI"), "https://api.z.ai/api/paas/v4/chat/completions");
  assert.equal(
    visionCompletionsUrl({}, "ZHIPU"),
    "https://open.bigmodel.cn/api/paas/v4/chat/completions",
  );
  assert.equal(
    visionCompletionsUrl({ Z_AI_MODE: "ZAI" }, "ZHIPU"),
    "https://api.z.ai/api/paas/v4/chat/completions",
  );
  assert.equal(
    visionCompletionsUrl(
      { PLATFORM_MODE: "CUSTOM", Z_AI_BASE_URL: "https://vision.example.test/v4///" },
      "ZAI",
    ),
    "https://vision.example.test/v4/chat/completions",
  );
  assert.equal(
    visionCompletionsUrl({ PLATFORM_MODE: "CUSTOM", Z_AI_BASE_URL: "" }, "ZAI"),
    "https://open.bigmodel.cn/api/paas/v4/chat/completions",
  );

  process.env.Z_AI_VISION_MODEL = "glm-5.3-flashx";
  process.env.Z_AI_VISION_REASONING_EFFORT = "low";
  const flashx = createServer("vision");
  assert.equal(flashx.kind, "stdio");
  assert.equal(flashx.env.Z_AI_VISION_REASONING_EFFORT, "low");
  assert.equal(flashx.env.Z_AI_VISION_MODEL_TEMPERATURE, "1");

  process.env.Z_AI_VISION_MODEL = "glm-5.3-custom";
  process.env.Z_AI_VISION_REASONING_EFFORT = "invalid-ignored-for-custom-model";
  const custom = createServer("vision");
  assert.equal(custom.kind, "stdio");
  assert.equal(custom.env.Z_AI_VISION_REASONING_EFFORT, undefined);
  assert.equal(custom.env.Z_AI_VISION_MODEL_TEMPERATURE, undefined);
  assert.equal(custom.env.Z_AI_VISION_MODEL_TOP_P, undefined);

  process.env.Z_AI_VISION_MODEL = "glm-5.3-flash";
  process.env.Z_AI_VISION_REASONING_EFFORT = "unsupported";
  assert.throws(
    () => createServer("vision"),
    /Z_AI_VISION_REASONING_EFFORT must be one of: low, high, max\./,
  );

  const probeScript = `
    const calls = [];
    globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(init.body) });
      return new Response("{}");
    };
    await import(${JSON.stringify(new URL("../src/vision-fetch.mjs", import.meta.url).href)});
    await fetch("https://api.z.ai/api/paas/v4/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "glm-5.3-flash", thinking: { type: "enabled" } }),
    });
    await fetch("https://api.z.ai/api/paas/v4/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "glm-5.3-custom", thinking: { type: "enabled" } }),
    });
    await fetch("https://other.example/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "glm-5.3-flash", thinking: { type: "enabled" } }),
    });
    process.stdout.write(JSON.stringify(calls));
  `;
  const adapterRun = spawnSync(process.execPath, ["--input-type=module", "-e", probeScript], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      Z_AI_VISION_CHAT_COMPLETIONS_URL: "https://api.z.ai/api/paas/v4/chat/completions",
      Z_AI_VISION_REASONING_EFFORT: "max",
    },
  });
  assert.equal(adapterRun.status, 0, adapterRun.stderr);
  /** @type {unknown} */
  const intercepted = JSON.parse(adapterRun.stdout);
  assert.deepEqual(intercepted, [
    {
      url: "https://api.z.ai/api/paas/v4/chat/completions",
      body: { model: "glm-5.3-flash", thinking: { type: "enabled" }, reasoning_effort: "max" },
    },
    {
      url: "https://api.z.ai/api/paas/v4/chat/completions",
      body: { model: "glm-5.3-custom", thinking: { type: "enabled" } },
    },
    {
      url: "https://other.example/chat/completions",
      body: { model: "glm-5.3-flash", thinking: { type: "enabled" } },
    },
  ]);
});

await test("aborting a shared connect waiter leaves the original attempt running", async () => {
  const owner = createServer("search");
  const client = new Client({ name: "fixture", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL("https://fixture.invalid/mcp"));
  /** @type {PromiseWithResolvers<void>} */
  const wait = Promise.withResolvers();
  client.connect = () => wait.promise;
  const first = connectWith(owner, undefined, () => ({ client, transport }));
  const controller = new AbortController();
  const joining = connectWith(owner, controller.signal, () => assert.fail("already connecting"));
  controller.abort();
  wait.resolve();
  assert.equal(await first, client);
  await assert.rejects(joining, /cancelled/);
  await closeServer(owner);
});

await test("only cancellation in the FIFO queue reports waiting for another call", async () => {
  const owner = createServer("search");
  const active = new AbortController();
  const queued = new AbortController();
  /** @type {PromiseWithResolvers<void>} */
  const started = Promise.withResolvers();
  /** @type {PromiseWithResolvers<void>} */
  const wait = Promise.withResolvers();
  const first = runExclusive(owner, active.signal, () => {
    started.resolve();
    return wait.promise;
  });
  await started.promise;
  const second = runExclusive(owner, queued.signal, () => assert.fail("cancelled before use"));
  queued.abort();
  await assert.rejects(second, /waiting for another/);
  active.abort();
  wait.resolve();
  await assert.rejects(first, /cancelled while (?:running|executing)/);
  await owner.callQueue;
});

await test("connectWith and closeServer handle cancellation and bounded HTTP shutdown races", async () => {
  {
    let closeCalls = 0;
    /** @type {PromiseWithResolvers<{ signal: AbortSignal }>} */
    const started = Promise.withResolvers();
    const transport = new StreamableHTTPClientTransport(new URL("https://fixture.invalid/mcp"));
    transport.close = () => {
      closeCalls += 1;
      return Promise.resolve();
    };
    const client = new Client({ name: "fixture", version: "1" });
    client.connect = (_transport, options) => {
      assert.ok(options?.signal !== undefined);
      started.resolve({ signal: options.signal });
      return new Promise(() => {
        /* Held until cancellation closes the transport. */
      });
    };
    /** @type {import("../src/servers.ts").ManagedServer} */
    const server = { id: "search", label: "cancelled connection", kind: "http" };
    const controller = new AbortController();
    const connecting = connectWith(server, controller.signal, () => ({ client, transport }));
    const connectOptions = await started.promise;
    controller.abort();
    await assert.rejects(connecting, /cancelled while connecting/);
    assert.equal(connectOptions.signal.aborted, true);
    assert.equal(closeCalls, 1);
    assert.equal(server.connection, undefined);
    assert.equal(server.connectPromise, undefined);
  }

  {
    let terminations = 0;
    const hangingClient = new Client({ name: "fixture", version: "1" });
    const rejectedClient = new Client({ name: "fixture", version: "1" });
    const hangingTransport = new StreamableHTTPClientTransport(
      new URL("https://fixture.invalid/mcp"),
      {
        sessionId: "hanging",
        fetch: async (_url, init) => {
          assert.equal(init?.method, "DELETE");
          terminations += 1;
          await delay(1_000, undefined, { signal: init.signal ?? undefined });
          return new Response();
        },
      },
    );
    const rejectedTransport = new StreamableHTTPClientTransport(
      new URL("https://fixture.invalid/mcp"),
      {
        sessionId: "rejected",
        fetch: (_url, init) => {
          assert.equal(init?.method, "DELETE");
          terminations += 1;
          return Promise.reject(new Error("delete failed"));
        },
      },
    );
    const hanging = createServer("search");
    const rejected = createServer("reader");
    await Promise.all([
      connectWith(hanging, undefined, () => ({
        client: hangingClient,
        transport: hangingTransport,
      })),
      connectWith(rejected, undefined, () => ({
        client: rejectedClient,
        transport: rejectedTransport,
      })),
    ]);
    hanging.connectPromise = new Promise(() => {
      /* Simulate a stalled connection. */
    });
    hanging.callQueue = new Promise(() => {
      /* Simulate a queued operation. */
    });
    const started = Date.now();
    await Promise.all([closeServer(hanging, 20), closeServer(rejected, 20)]);
    assert.ok(Date.now() - started < 500);
    assert.equal(terminations, 2);
    assert.equal(hangingClient.transport, undefined);
    assert.equal(rejectedClient.transport, undefined);
    assert.equal(hanging.connection, undefined);
    assert.equal(hanging.connectPromise, undefined);
    assert.equal(hanging.callQueue, undefined);
  }

  await Promise.all(
    ["authentication", "initialize"].map(async (phase) => {
      let closeCalls = 0;
      /** @type {PromiseWithResolvers<void>} */
      const wait = Promise.withResolvers();
      /** @type {PromiseWithResolvers<void>} */
      const started = Promise.withResolvers();
      const transport = new StreamableHTTPClientTransport(new URL("https://fixture.invalid/mcp"));
      transport.terminateSession = () => Promise.resolve();
      transport.close = () => {
        closeCalls += 1;
        return Promise.resolve();
      };
      const client = new Client({ name: "fixture", version: "1" });
      client.connect = () => {
        started.resolve();
        return phase === "initialize" ? wait.promise : Promise.resolve();
      };
      /** @type {import("../src/servers.ts").ManagedServer} */
      const server = { id: "search", label: "shutdown race", kind: "http" };
      const pending = connectWith(server, undefined, async () => {
        if (phase === "authentication") {
          started.resolve();
          await wait.promise;
        }
        return { client, transport };
      });
      const rejected = assert.rejects(pending, /cancelled|shut down/);
      await started.promise;
      await Promise.all([closeServer(server), closeServer(server)]);
      wait.resolve();
      await rejected;
      assert.equal(closeCalls, 1, `${phase}: teardown closes each owned transport once`);
      assert.equal(server.connection, undefined);
      await assert.rejects(
        () => connectWith(server, undefined, () => ({ client, transport })),
        /shut down/,
      );
    }),
  );
});
