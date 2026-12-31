import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { getActiveServers } from "../src/runtime-state.ts";
import {
  openHttpSession,
  RAW_FALLBACK_KEY,
  RAW_SEARCH_KEY,
  SEARCH_KEY,
  searchOwner,
} from "./helpers/http-fixture.mjs";
import { invokeTool, textContent } from "./helpers/native-harness.mjs";

nodeTest(
  "split extension resources enforce TypeBox schemas, render errors, and release transports on reload/shutdown",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const { http, session, notifications, errors, close } = await openHttpSession(cleanup);

    const loaded = session.resourceLoader.getExtensions();
    assert.deepEqual(loaded.errors, []);
    assert.equal(loaded.extensions.length, 5);
    for (const [resource, tool] of /** @type {const} */ ([
      ["search", "z_ai_search"],
      ["reader", "z_ai_reader"],
      ["zread", "z_ai_zread"],
      ["vision", "z_ai_vision"],
    ])) {
      const path = fileURLToPath(new URL(`../extensions/zai-mcp-${resource}.ts`, import.meta.url));
      const extension = loaded.extensions.find((entry) => entry.path === path);
      assert.ok(extension !== undefined);
      assert.deepEqual([...extension.tools.keys()], [tool]);
    }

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

    const connected = searchOwner(session);
    assert.ok(connected.connection !== undefined);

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

    await close();
    assert.deepEqual(getActiveServers(session.sessionManager), []);
    assert.deepEqual(errors, []);
  },
);
