import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { getActiveServers } from "../src/runtime-state.ts";
import { startHttpMcpFixture } from "./helpers/http-fixture.mjs";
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

nodeTest(
  "concurrent sessions, trusted project overrides, and shared services isolate status and rebind after shutdown",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup);
    const http = await startHttpMcpFixture(cleanup);

    const sessionOptions = {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    };
    const [first, second] = await Promise.all([
      openBoundSession(cleanup, sessionOptions),
      openBoundSession(cleanup, sessionOptions),
    ]);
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

    const bindShared = await createSessionBinder(cleanup, sessionOptions);
    const terminationsBefore = http.terminations();
    const initializationsBefore = http.initializations();
    const sharedFirst = await bindShared();
    await assert.rejects(
      () => invokeTool(sharedFirst.session, "z_ai_search", { query: "fixture-error" }),
      /Owned service failure/,
    );
    const sharedSecond = await bindShared();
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

    const rebound = await bindShared();
    const reboundResult = await invokeTool(rebound.session, "z_ai_search", { query: "rebound" });
    assert.equal(textContent(reboundResult), "Local search result");
    assert.equal(http.initializations(), initializationsBefore + 3);
    await rebound.close();
    assert.equal(http.terminations(), terminationsBefore + 3);

    for (const bound of [first, second, filtered, sharedFirst, sharedSecond, rebound]) {
      assert.deepEqual(bound.errors, []);
    }
  },
);
