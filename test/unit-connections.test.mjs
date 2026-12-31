import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { closeServer, connectWith, runExclusive } from "../src/connections.ts";
import { createServer } from "../src/servers.ts";

nodeTest("aborting a shared connect waiter leaves the original attempt running", async () => {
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

nodeTest("only cancellation in the FIFO queue reports waiting for another call", async () => {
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

nodeTest(
  "teardown deletes partial HTTP sessions on cancel or shutdown and redacts cleanup failures",
  async (t) => {
    const warning = t.mock.method(process.stderr, "write", () => true);
    const privateStatus = "synthetic-bearer-in-cleanup-status";
    for (const mode of [
      "cancel",
      "shutdown",
      "cancel-with-delete-failure",
      "shutdown-with-delete-failure",
    ]) {
      const owner = createServer("search");
      const client = new Client({ name: "fixture", version: "1" });
      const url = new URL("https://fixture.invalid/mcp");
      const controller = new AbortController();
      /** @type {PromiseWithResolvers<void>} */
      const stalled = Promise.withResolvers();
      /** @type {(string | null)[]} */
      const deletions = [];
      /** @type {typeof fetch} */
      const fetchFixture = async (_url, init) => {
        if (init?.method === "DELETE") {
          // Fetch can start processing the DELETE after the SDK has closed the original transport.
          await delay(0);
          init.signal?.throwIfAborted();
          deletions.push(new Headers(init.headers).get("mcp-session-id"));
          if (mode.endsWith("failure")) {
            return new Response(null, { status: 500, statusText: privateStatus });
          }
          return new Response(null, { status: 204 });
        }
        assert.equal(init?.method, "POST");
        const signal = init.signal;
        assert.ok(signal);
        const body = new ReadableStream(
          {
            pull(stream) {
              signal.addEventListener("abort", () => stream.error(signal.reason), { once: true });
              stalled.resolve();
            },
          },
          { highWaterMark: 0 },
        );
        return new Response(body, {
          headers: { "content-type": "application/json", "mcp-session-id": "partial-session" },
        });
      };
      const transport = new StreamableHTTPClientTransport(url, { fetch: fetchFixture });
      const originalClose = t.mock.method(transport, "close");
      const resumed = new StreamableHTTPClientTransport(url, {
        sessionId: "partial-session",
        fetch: fetchFixture,
      });
      const resumedClose = t.mock.method(resumed, "close");
      const connecting = connectWith(owner, controller.signal, () => ({
        client,
        transport,
        resumeSession: (sessionId) => {
          assert.equal(sessionId, resumed.sessionId);
          return resumed;
        },
      }));
      const rejected = assert.rejects(connecting, /cancelled while connecting/i);
      await stalled.promise;
      assert.equal(transport.sessionId, "partial-session");
      if (mode.startsWith("cancel")) {
        controller.abort();
      } else {
        await Promise.all([closeServer(owner), closeServer(owner)]);
      }
      await rejected;
      assert.deepEqual(deletions, ["partial-session"], mode);
      assert.equal(originalClose.mock.callCount(), 1, mode);
      assert.equal(resumedClose.mock.callCount(), 1, mode);
    }
    const messages = warning.mock.calls.map((call) => String(call.arguments[0]));
    assert.equal(messages.length, 2);
    for (const message of messages) {
      assert.match(message, /cleanup failed.*terminate HTTP session/iu);
      assert.ok(!message.includes(privateStatus));
    }
  },
);

nodeTest("connectWith aborts and cleans up when cancelled during initialize", async () => {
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
  const server = createServer("search");
  const controller = new AbortController();
  const connecting = connectWith(server, controller.signal, () => ({ client, transport }));
  const connectOptions = await started.promise;
  controller.abort();
  await assert.rejects(connecting, /cancelled while connecting/);
  assert.equal(connectOptions.signal.aborted, true);
  assert.equal(closeCalls, 1);
  assert.equal(server.connection, undefined);
  assert.equal(server.connectPromise, undefined);
});

nodeTest("closeServer bounds hanging or failing HTTP session termination", async (t) => {
  const warnings = t.mock.method(process.stderr, "write", () => true);
  let terminations = 0;
  /** @type {AbortSignal | null | undefined} */
  let hangingSignal;
  const hangingClient = new Client({ name: "fixture", version: "1" });
  const rejectedClient = new Client({ name: "fixture", version: "1" });
  const hangingTransport = new StreamableHTTPClientTransport(
    new URL("https://fixture.invalid/mcp"),
    {
      sessionId: "hanging",
      fetch: async (_url, init) => {
        assert.equal(init?.method, "DELETE");
        terminations += 1;
        hangingSignal = init.signal;
        assert.ok(hangingSignal !== undefined && hangingSignal !== null);
        await delay(60_000, undefined, { ref: false, signal: hangingSignal });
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
  await Promise.all([closeServer(hanging, 20), closeServer(rejected, 20)]);
  assert.equal(hangingSignal?.aborted, true);
  assert.equal(terminations, 2);
  assert.equal(hangingClient.transport, undefined);
  assert.equal(rejectedClient.transport, undefined);
  assert.equal(hanging.connection, undefined);
  assert.equal(rejected.connection, undefined);
  assert.equal(warnings.mock.callCount(), 2);
});

nodeTest(
  "closeServer during authentication or initialize closes transport once and rejects future connects",
  async () => {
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
        const server = createServer("search");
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
  },
);
