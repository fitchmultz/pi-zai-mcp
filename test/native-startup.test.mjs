import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test as nodeTest } from "node:test";
import { isRecord } from "../src/tools.ts";
import { createNativeFixture, openBoundSession, PACKAGE_ROOT } from "./helpers/native-harness.mjs";

nodeTest(
  "startup defers MCP client imports, declares tool prompt metadata, and routes status by mode",
  async (t) => {
    /** @type {string[]} */
    const eagerMcpModules = [];
    const hooks = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier.startsWith("@modelcontextprotocol/client")) {
          eagerMcpModules.push(specifier);
        }
        return nextResolve(specifier, context);
      },
    });
    try {
      await Promise.all([
        import("../extensions/zai-mcp-search.ts"),
        import("../extensions/zai-mcp-reader.ts"),
        import("../extensions/zai-mcp-zread.ts"),
        import("../extensions/zai-mcp-vision.ts"),
        import("../extensions/zai-mcp-status.ts"),
      ]);
    } finally {
      hooks.deregister();
    }
    assert.deepEqual(eagerMcpModules, []);

    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, { Z_AI_API_KEY: "unit-test-key" });
    const { session } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });

    const command = session.extensionRunner.getCommand("zai-mcp-status");
    assert.ok(command !== undefined);
    const baseCtx = session.extensionRunner.createCommandContext();
    /** @type {unknown} */
    let entries;
    await command.handler("", {
      ...baseCtx,
      hasUI: true,
      mode: "rpc",
      ui: {
        ...baseCtx.ui,
        notify: (message, type) => {
          assert.equal(type, "info");
          entries = JSON.parse(message);
        },
      },
    });
    assert.ok(Array.isArray(entries) && entries.every(isRecord));
    assert.deepEqual(
      entries.map((entry) => entry["id"]),
      ["search", "reader", "zread", "vision"],
    );
    for (const entry of entries) {
      assert.equal(entry["toolRegistered"], true);
      assert.equal(entry["connected"], false);
      assert.equal(entry["connectionStatus"], "lazy_not_connected_until_first_use");
      assert.ok(typeof entry["id"] === "string");
      const name = `z_ai_${entry["id"]}`;
      const tool = session.extensionRunner.getToolDefinition(name);
      assert.ok(tool !== undefined, `${name} is registered`);
      assert.ok(
        tool.promptSnippet !== undefined && tool.promptSnippet.length > 0,
        `${name} declares prompt routing metadata`,
      );
      assert.ok(
        tool.promptGuidelines !== undefined &&
          tool.promptGuidelines.length > 0 &&
          tool.promptGuidelines.every((guideline) => guideline.includes(name)),
        `${name} names itself in every prompt guideline`,
      );
    }

    for (const [mode, stream] of /** @type {const} */ ([
      ["json", process.stderr],
      ["print", process.stdout],
    ])) {
      /** @type {string[]} */
      const chunks = [];
      const writeMock = t.mock.method(
        stream,
        "write",
        /** @param {string | Readonly<Pick<Uint8Array, "toString">>} chunk */ (chunk) => {
          chunks.push(String(chunk));
          return true;
        },
      );
      try {
        await command.handler("", {
          ...baseCtx,
          hasUI: false,
          mode,
          ui: {
            ...baseCtx.ui,
            notify: () => assert.fail(`notify should not run in ${mode} mode`),
          },
        });
      } finally {
        writeMock.mock.restore();
      }
      assert.deepEqual(JSON.parse(chunks.join("")), entries);
    }
  },
);
