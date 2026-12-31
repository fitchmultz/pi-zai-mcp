import assert from "node:assert/strict";
import fs, { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test as nodeTest } from "node:test";
import { DEFAULT_MAX_BYTES } from "@earendil-works/pi-coding-agent";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { summarizeMcpResult, truncateForTool } from "../src/output.ts";
import { getActiveServers } from "../src/runtime-state.ts";
import { isolateEnv } from "./helpers/env.mjs";
import {
  createNativeFixture,
  invokeTool,
  openBoundSession,
  PACKAGE_ROOT,
} from "./helpers/native-harness.mjs";

nodeTest(
  "truncateForTool enforces pass-through, Windows no-disk policy, UTF-8 splits, and private POSIX spills",
  async (t) => {
    const small = await truncateForTool("small");
    assert.equal(small.content, "small");
    assert.deepEqual(small.details, { truncated: false });

    const sharedTemp = await mkdtemp(join(tmpdir(), "zai-mcp-spill-test-"));
    t.after(() => rm(sharedTemp, { recursive: true, force: true }));
    isolateEnv(t, { TEMP: sharedTemp, TMP: sharedTemp, TMPDIR: sharedTemp });

    const marker = "full-output-tail";
    const withheld = await truncateForTool("long response\n".repeat(10_000) + marker, {
      platform: "win32",
    });
    assert.deepEqual(withheld.details, { truncated: true });
    assert.match(withheld.content, /not saved to disk/i);
    assert.ok(!withheld.content.includes(marker));
    assert.deepEqual(await readdir(sharedTemp), []);

    const multibyte = `é${"🦊".repeat(17_000)}`;
    const winByte = await truncateForTool(multibyte, { platform: "win32" });
    const preview = winByte.content.split("\n\n")[0];
    assert.ok(preview !== undefined && multibyte.startsWith(preview));
    assert.ok(Buffer.byteLength(preview) <= DEFAULT_MAX_BYTES);
    assert.ok(Buffer.byteLength(preview) >= DEFAULT_MAX_BYTES - 3);

    if (process.platform !== "win32") {
      const previousMask = process.umask(0o000);
      try {
        const posix = await truncateForTool(multibyte);
        const file = posix.details.file;
        assert.ok(file !== undefined);
        try {
          assert.ok(posix.content.startsWith(`${preview}\n\n`));
          assert.ok(posix.content.includes(file));
          assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
          assert.equal((await stat(file)).mode & 0o777, 0o600);
          assert.equal(await readFile(file, "utf8"), multibyte);
        } finally {
          await rm(dirname(file), { recursive: true, force: true });
        }
      } finally {
        process.umask(previousMask);
      }
    }
  },
);

nodeTest("summarizeMcpResult handles mirrored, distinct, and deep structured content", () => {
  const mirrored = summarizeMcpResult({
    content: [{ type: "text", text: '  {"b":2,"a":1}' }],
    structuredContent: { a: 1, b: 2 },
  });
  assert.equal(mirrored, '  {"b":2,"a":1}');

  const distinct = summarizeMcpResult({
    content: [{ type: "text", text: "summary" }],
    structuredContent: { count: 1 },
  });
  assert.ok(distinct.includes("summary"));
  assert.ok(distinct.includes('"count": 1'));

  const deepText = `${'{"a":'.repeat(2_000)}0${"}".repeat(2_000)}`;
  /** @type {unknown} */
  const deepStructured = JSON.parse(deepText);
  const deepResult = summarizeMcpResult({
    content: [{ type: "text", text: deepText }],
    structuredContent: deepStructured,
  });
  assert.ok(deepResult.startsWith(`${deepText}\n\n`));
  assert.ok(deepResult.includes('"a": {'));
});

nodeTest("cancellation during spill creation removes the entire temporary directory", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "zai-abort-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  isolateEnv(t, { TEMP: temp, TMP: temp, TMPDIR: temp });
  const controller = new AbortController();
  const pending = truncateForTool("x".repeat(DEFAULT_MAX_BYTES + 1), {
    platform: "linux",
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(pending, /abort|cancelled/i);
  assert.deepEqual(await readdir(temp), []);
});

nodeTest("spill cleanup reports secondary failures without replacing cancellation", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "zai-abort-cleanup-"));
  const { open: openFile, rm: removeDir } = fs;
  t.after(() => removeDir(temp, { recursive: true, force: true }));
  isolateEnv(t, { TEMP: temp, TMP: temp, TMPDIR: temp });
  const controller = new AbortController();
  const reason = new Error("cancel spill");
  const privateText = "private spill contents";
  const closeFailure = Object.assign(new Error(privateText), { code: "EIO" });
  const removeFailure = Object.assign(new Error(privateText), { code: "EACCES" });
  /** @type {unknown} */
  let primary;
  const openMock = t.mock.method(
    fs,
    "open",
    async (/** @type {Parameters<typeof fs.open>} */ ...args) => {
      const handle = await openFile(...args);
      const close = handle.close.bind(handle);
      const write = handle.writeFile.bind(handle);
      t.mock.method(
        handle,
        "writeFile",
        async (/** @type {Parameters<typeof write>} */ ...writeArgs) => {
          controller.abort(reason);
          try {
            await write(...writeArgs);
          } catch (error) {
            primary = error;
            throw error;
          }
        },
      );
      t.mock.method(handle, "close", async () => {
        await close();
        throw closeFailure;
      });
      return handle;
    },
  );
  const removeMock = t.mock.method(fs, "rm", () => Promise.reject(removeFailure));
  const stderr = t.mock.method(process.stderr, "write", () => true);
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      truncateForTool(privateText.padEnd(DEFAULT_MAX_BYTES + 1, "x"), {
        platform: "linux",
        signal: controller.signal,
      }),
      (error) => {
        assert.equal(error, primary);
        assert.ok(error instanceof Error && error.name === "AbortError");
        assert.equal(error.cause, reason);
        return true;
      },
    );
    const messages = stderr.mock.calls.map((call) => String(call.arguments[0]));
    assert.equal(messages.length, 2);
    assert.match(messages[0] ?? "", /close.*EIO/iu);
    assert.match(messages[1] ?? "", /remove.*EACCES/iu);
    assert.ok(messages.every((message) => !message.includes(privateText)));
  } finally {
    openMock.mock.restore();
    removeMock.mock.restore();
    syncBuiltinESMExports();
  }
});

nodeTest(
  "cancellation at spill handoff removes completed result and error files",
  { skip: process.platform === "win32" },
  async (t) => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: "fixture-key" });
    const { session } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    const owner = getActiveServers(session.sessionManager).find((server) => server.id === "search");
    assert.ok(owner !== undefined);
    const client = new Client({ name: "spill-fixture", version: "1" });
    owner.connection = {
      client,
      transport: new StreamableHTTPClientTransport(new URL("https://fixture.invalid/mcp")),
      shouldDisconnect: () => false,
      close: () => client.close(),
    };
    const openFile = fs.open;
    /** @type {{abort: () => void; turns: number} | undefined} */
    let cancelSpill;
    const openMock = t.mock.method(
      fs,
      "open",
      async (/** @type {Parameters<typeof fs.open>} */ ...args) => {
        const cancel = cancelSpill;
        assert.ok(cancel !== undefined);
        const handle = await openFile(...args);
        const close = handle.close.bind(handle);
        t.mock.method(handle, "close", async () => {
          await close();
          // Let saveOutput finish before aborting the index.ts continuation.
          let { turns } = cancel;
          queueMicrotask(function abortAtHandoff() {
            turns -= 1;
            if (turns === 0) {
              cancel.abort();
            } else {
              queueMicrotask(abortAtHandoff);
            }
          });
        });
        return handle;
      },
    );
    syncBuiltinESMExports();
    try {
      for (const isError of [false, true]) {
        await t.test(isError ? "error" : "result", async (subtest) => {
          const temp = await mkdtemp(join(fixture.root, "spills-"));
          isolateEnv(subtest, { TMPDIR: temp, TMP: temp, TEMP: temp });
          subtest.mock.method(client, "callTool", () =>
            Promise.resolve({
              isError,
              content: [{ type: "text", text: "x".repeat(DEFAULT_MAX_BYTES + 1) }],
            }),
          );
          const controller = new AbortController();
          const reason = new Error("cancel after writing spill");
          cancelSpill = { abort: () => controller.abort(reason), turns: isError ? 5 : 4 };
          await assert.rejects(
            invokeTool(session, "z_ai_search", { query: "spill" }, controller.signal),
            (error) => {
              assert.ok(error instanceof Error);
              assert.match(error.message, /cancelled while running/i);
              assert.equal(error.cause, reason);
              return true;
            },
          );
          assert.deepEqual(await readdir(temp), []);
        });
      }
    } finally {
      openMock.mock.restore();
      syncBuiltinESMExports();
    }
  },
);
