import assert from "node:assert/strict";
import fs, { mkdir, readdir } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { closeServer } from "../src/connections.ts";
import { openHttpSession, RAW_SEARCH_KEY, searchOwner } from "./helpers/http-fixture.mjs";
import { invokeTool, readServerStatus } from "./helpers/native-harness.mjs";

nodeTest(
  "cancellation or shutdown while formatting a large result or error leaves no spill",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const { fixture, session } = await openHttpSession(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
    await invokeTool(session, "z_ai_search", { query: "connect" });
    const owner = searchOwner(session);
    assert.ok(owner.redact !== undefined);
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
  const { fixture, session } = await openHttpSession(cleanup, { Z_AI_API_KEY: RAW_SEARCH_KEY });
  await invokeTool(session, "z_ai_search", { query: "connect" });
  const owner = searchOwner(session);
  assert.ok(owner.redact !== undefined);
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
  const { session, notifications } = await openHttpSession(cleanup, {
    Z_AI_API_KEY: RAW_SEARCH_KEY,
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
    const { fixture, session, notifications } = await openHttpSession(cleanup, {
      Z_AI_API_KEY: RAW_SEARCH_KEY,
    });
    await assert.rejects(
      invokeTool(session, "z_ai_search", { query: "fixture-error" }),
      /Owned service failure/,
    );
    const owner = searchOwner(session);
    assert.ok(owner.redact !== undefined);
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
