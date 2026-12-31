import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";
import { setImmediate } from "node:timers/promises";
import { openHttpSession, RAW_SEARCH_KEY, searchOwner } from "./helpers/http-fixture.mjs";
import { invokeTool, readServerStatus } from "./helpers/native-harness.mjs";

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
    const { http, session, errors } = await openHttpSession(cleanup, {
      ZAI_CODING_CN_API_KEY: "  bEaReR   synthetic-cn-credential  ",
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
  "closed and expired HTTP MCP sessions recover only on the next explicit call without replay",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const { http, session, notifications, errors } = await openHttpSession(cleanup, {
      Z_AI_API_KEY: RAW_SEARCH_KEY,
    });

    await assert.rejects(
      () => invokeTool(session, "z_ai_search", { query: "fixture-error" }),
      /Owned service failure/,
    );
    assert.equal(http.calls.length, 1, "failed MCP calls are never replayed");
    const failed = await readServerStatus(session, notifications);
    assert.equal(failed["connected"], true);
    assert.ok(typeof failed["lastError"] === "string");
    assert.match(failed["lastError"], /Owned service failure/);

    await invokeTool(session, "z_ai_search", { query: "after-service-error" });
    assert.equal((await readServerStatus(session, notifications))["lastError"], undefined);

    const owner = searchOwner(session);
    assert.ok(owner.connection !== undefined);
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

nodeTest("timed-out credential resolution cannot start a late connection", async (t) => {
  await using cleanup = new AsyncDisposableStack();
  const { http, session } = await openHttpSession(cleanup, { Z_AI_MCP_TIMEOUT_MS: "500" });
  /** @type {PromiseWithResolvers<undefined>} */
  const auth = Promise.withResolvers();
  const { modelRegistry } = session.extensionRunner.createContext();
  const lookup = t.mock.method(modelRegistry, "getProviderAuth", () => auth.promise);
  try {
    await assert.rejects(
      invokeTool(session, "z_ai_search", { query: "auth" }, AbortSignal.timeout(4_000)),
      /timed out/i,
    );
  } finally {
    auth.resolve(undefined);
  }
  await setImmediate();
  assert.equal(lookup.mock.callCount(), 1, "no fallback lookup after cancellation");
  assert.deepEqual(http.urls, []);
});

for (const [query, key, error, calls] of /** @type {const} */ ([
  [
    "rejected notification",
    "synthetic-failed-notification",
    /Fixture refused initialized notification/,
    0,
  ],
  ["stalled notification", "synthetic-stalled-notification", /timed out/i, 0],
  ["stalled-call", "synthetic-call", /timed out/i, 1],
])) {
  nodeTest(`${query} retires the HTTP session without replay`, async () => {
    await using cleanup = new AsyncDisposableStack();
    const { http, session } = await openHttpSession(cleanup, {
      Z_AI_API_KEY: key,
      Z_AI_MCP_TIMEOUT_MS: "500",
    });
    await assert.rejects(
      invokeTool(session, "z_ai_search", { query }, AbortSignal.timeout(4_000)),
      error,
    );
    assert.equal(http.initializations(), 1);
    assert.equal(http.calls.length, calls);
    assert.equal(http.deletions.length, 1);
    const [headers] = http.deletions;
    assert.equal(headers?.authorization, `Bearer ${key}`);
    assert.equal(headers["mcp-session-id"], "fixture-session-1");
    assert.equal(typeof headers["mcp-protocol-version"], "string");
  });
}
