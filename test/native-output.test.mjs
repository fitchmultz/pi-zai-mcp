import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test as nodeTest } from "node:test";
import { isRecord } from "../src/tools.ts";
import { isolateEnv } from "./helpers/env.mjs";
import {
  assertNoCredential,
  openHttpSession,
  RAW_FALLBACK_KEY,
  RAW_SEARCH_KEY,
  searchOwner,
} from "./helpers/http-fixture.mjs";
import { invokeTool, readServerStatus, textContent } from "./helpers/native-harness.mjs";

const ZERO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * @param {import("./helpers/native-harness.mjs").NativeSession} session
 * @param {(context: ReturnType<import("./helpers/native-harness.mjs").NativeSession["extensionRunner"]["createToolContext"]>) => Promise<void>} run
 */
async function withToolRunnerContext(session, run) {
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
      usage: ZERO_USAGE,
      stopReason: "toolUse",
      timestamp: Date.now(),
    },
  ];
  try {
    await run(session.extensionRunner.createToolContext("fixture-parent", undefined));
  } finally {
    state.messages = previousMessages;
  }
}

/** @param {string} file */
async function assertPrivatePermissions(file) {
  assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
}

nodeTest(
  "HTTP credentials validate pre-transport and redact across errors, echoes, and private spills",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const { http, session, notifications, errors } = await openHttpSession(cleanup);

    const invalidMessage =
      "Invalid Z.AI API key format in Z_AI_API_KEY; check credential for whitespace or control characters.";
    await withToolRunnerContext(session, async (context) => {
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
      assert.deepEqual(http.urls, []);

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
    });

    process.env["Z_AI_API_KEY"] = RAW_SEARCH_KEY;
    process.env["ZAI_API_KEY"] = RAW_FALLBACK_KEY;

    const mirrored = await invokeTool(session, "z_ai_search", { query: "mirrored-result" });
    assert.ok(isRecord(mirrored.structuredContent));
    assert.equal(mirrored.structuredContent["truncated"], false);
    assert.equal(
      textContent(mirrored),
      JSON.stringify({ source: "fixture", body: "a".repeat(28_000) }),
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
      await assertPrivatePermissions(file);
    }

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

    const owner = searchOwner(session);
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
          await assertPrivatePermissions(file);
        } finally {
          await rm(dirname(file), { recursive: true, force: true });
        }
      }
    }

    assert.deepEqual(errors, []);
  },
);
