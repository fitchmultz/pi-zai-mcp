import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { watch } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test as nodeTest } from "node:test";
import { getActiveServers } from "../src/runtime-state.ts";
import { isRecord } from "../src/tools.ts";
import { isolateEnv } from "./helpers/env.mjs";
import {
  createNativeFixture,
  invokeTool,
  openBoundSession,
  PACKAGE_ROOT,
  textContent,
} from "./helpers/native-harness.mjs";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aONsAAAAASUVORK5CYII=",
  "base64",
);
const FIXTURE_TIMEOUT_MS = 10_000;

/**
 * @param {import("@earendil-works/pi-coding-agent").AgentSession} session
 * @param {Readonly<{ serverName?: string; logPath?: string }>} [options]
 */
function prepareVisionFixture(session, options = {}) {
  const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "vision");
  assert.ok(owner?.kind === "stdio");
  const preloadUrl = new URL("./fixtures/vision-offline.mjs", import.meta.url);
  if (options.serverName !== undefined) {
    preloadUrl.searchParams.set("serverName", options.serverName);
  }
  if (options.logPath !== undefined) {
    preloadUrl.searchParams.set("logPath", options.logPath);
  }
  owner.args.unshift("--import", preloadUrl.href);
  const vision = session.extensionRunner.getToolDefinition("z_ai_vision");
  assert.ok(vision !== undefined);
  return vision;
}

/**
 * Waits for a child log marker using both fs.watch and a 25ms polling fallback and returns the recorded child PID.
 * @param {string} file
 * @param {string} marker
 * @returns {Promise<number>}
 */
function waitForMarkerPid(file, marker) {
  const pattern = new RegExp(`${RegExp.escape(marker)} pid=(\\d+)`);
  return new Promise((resolve, reject) => {
    let settled = false;
    /**
     * @param {number} [pid]
     * @param {Readonly<Error>} [error]
     */
    const finish = (pid, error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      clearInterval(poller);
      observer.close();
      if (error !== undefined) {
        reject(error);
      } else if (pid !== undefined) {
        resolve(pid);
      }
    };
    const check = () => {
      readFile(file, "utf8")
        .then((text) => {
          const match = pattern.exec(text)?.[1];
          if (match !== undefined) {
            finish(Number(match));
          }
        })
        .catch(
          /** @param {unknown} error */ (error) => {
            finish(
              undefined,
              error instanceof Error ? error : new Error("Unable to read offline fixture marker"),
            );
          },
        );
    };
    const observer = watch(file, check);
    observer.on("error", (error) => finish(undefined, error));
    const deadline = setTimeout(() => {
      finish(undefined, new Error(`Offline fixture did not reach ${marker}`));
    }, FIXTURE_TIMEOUT_MS);
    const poller = setInterval(check, 25);
    check();
  });
}

nodeTest(
  "real offline vision child drains high-volume stderr, isolates credentials/env/logs, and resolves per-call media sources",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, {
      Z_AI_API_KEY: " \tbEaReR\tsynthetic-zai-credential ",
      SERVER_NAME: "fixture-flood-stderr",
    });
    const image = join(fixture.root, "image.png");
    const literalBytes = Buffer.concat([TINY_PNG, Buffer.from("literal-at")]);
    const videoBytes = Buffer.from("synthetic offline media bytes");
    await Promise.all([
      mkdir(join(fixture.root, "@captures"), { recursive: true }),
      mkdir(join(fixture.root, "captures"), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(image, TINY_PNG),
      writeFile(join(fixture.root, "@captures/error.png"), literalBytes),
      writeFile(join(fixture.root, "captures/error.png"), TINY_PNG),
      writeFile(join(fixture.root, "clip.mp4"), videoBytes),
    ]);

    const { session, errors } = await openBoundSession(cleanup, {
      cwd: fixture.root,
      agentDir: fixture.agentDir,
      additionalExtensionPaths: [PACKAGE_ROOT],
    });
    prepareVisionFixture(session);

    const primary = await invokeTool(session, "z_ai_vision", {
      action: "analyze_image",
      image_source: `@${basename(image)}`,
      prompt: "Report the intercepted offline request",
    });
    const receipt = /** @type {unknown} */ (JSON.parse(textContent(primary)));
    assert.ok(isRecord(receipt));
    assert.equal(
      receipt["keyHash"],
      createHash("sha256").update("synthetic-zai-credential").digest("hex"),
    );
    assert.equal(receipt["authorizationMatchesEnv"], true);
    assert.deepEqual(receipt["unrelatedEnvironment"], []);
    assert.equal(receipt["model"], "glm-5.3-flash");
    assert.deepEqual(receipt["thinking"], { type: "enabled" });
    assert.equal(receipt["reasoningEffort"], "high");
    assert.equal(receipt["temperature"], 1);
    assert.equal(receipt["topP"], 0.95);
    assert.equal(receipt["maxTokens"], 42);
    assert.equal(receipt["url"], "https://api.z.ai/api/paas/v4/chat/completions");
    assert.equal(receipt["logPath"], fixture.logPath);
    const imageDataUrl = `data:image/png;base64,${TINY_PNG.toString("base64")}`;
    assert.deepEqual(receipt["sources"], [imageDataUrl]);

    const literal = await invokeTool(session, "z_ai_vision", {
      action: "analyze_image",
      image_source: "@captures/error.png",
      prompt: "Preserve literal @-prefixed directory",
    });
    const literalReceipt = /** @type {unknown} */ (JSON.parse(textContent(literal)));
    assert.ok(isRecord(literalReceipt));
    assert.deepEqual(literalReceipt["sources"], [
      `data:image/png;base64,${literalBytes.toString("base64")}`,
    ]);

    const diff = await invokeTool(session, "z_ai_vision", {
      action: "ui_diff_check",
      expected_image_source: "@image.png",
      actual_image_source: "@./image.png",
      prompt: "Compare offline inputs",
    });
    const diffReceipt = /** @type {unknown} */ (JSON.parse(textContent(diff)));
    assert.ok(isRecord(diffReceipt));
    assert.deepEqual(diffReceipt["sources"], [imageDataUrl, imageDataUrl]);

    const video = await invokeTool(session, "z_ai_vision", {
      action: "analyze_video",
      video_source: "@clip.mp4",
      prompt: "Inspect offline media path",
    });
    const videoReceipt = /** @type {unknown} */ (JSON.parse(textContent(video)));
    assert.ok(isRecord(videoReceipt));
    assert.deepEqual(videoReceipt["sources"], [
      `data:video/mp4;base64,${videoBytes.toString("base64")}`,
    ]);

    const remote = await invokeTool(session, "z_ai_vision", {
      action: "analyze_image",
      image_source: "HTTPS://public.example.invalid/fixture.png",
      prompt: "Preserve the remote URL",
    });
    const remoteReceipt = /** @type {unknown} */ (JSON.parse(textContent(remote)));
    assert.ok(isRecord(remoteReceipt));
    assert.deepEqual(remoteReceipt["sources"], ["HTTPS://public.example.invalid/fixture.png"]);

    delete process.env["SERVER_NAME"];
    delete process.env["Z_AI_API_KEY"];
    process.env["ZAI_CODING_CN_API_KEY"] = "synthetic-cn-credential";
    await session.reload();
    prepareVisionFixture(session);
    const cn = await invokeTool(session, "z_ai_vision", {
      action: "analyze_image",
      image_source: image,
      prompt: "Verify China vision endpoint",
    });
    const cnReceipt = /** @type {unknown} */ (JSON.parse(textContent(cn)));
    assert.ok(isRecord(cnReceipt));
    assert.equal(cnReceipt["url"], "https://open.bigmodel.cn/api/paas/v4/chat/completions");

    delete process.env["ZAI_CODING_CN_API_KEY"];
    process.env["Z_AI_API_KEY"] = "your_api_key";
    await session.reload();
    const vision = prepareVisionFixture(session);
    await assert.rejects(
      () =>
        vision.execute(
          "vision-placeholder",
          {
            action: "analyze_image",
            image_source: image,
            prompt: "Must not borrow ANTHROPIC_AUTH_TOKEN",
          },
          undefined,
          undefined,
          session.extensionRunner.createToolContext("fixture-call", undefined),
        ),
      /Connection closed|Z_AI_API_KEY/,
    );

    assert.match(await readFile(fixture.logPath, "utf8"), /Report the intercepted offline request/);
    await assert.rejects(() => access(join(fixture.childHome, ".zai")), { code: "ENOENT" });
    assert.deepEqual(errors, []);
  },
);

nodeTest(
  "vision initialize and call cancellation/timeout retire the child before the next queued request",
  async (t) => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, {
      Z_AI_API_KEY: "synthetic-zai-credential",
    });
    const exerciseTimeout = "1500";
    const startupTimeout = String(FIXTURE_TIMEOUT_MS);
    const image = join(fixture.root, "image.png");
    await writeFile(image, TINY_PNG);

    // Keep cold child launches from competing for the timeout each case is exercising.
    for (const { phase, mode } of [
      { phase: "call", mode: "cancel" },
      { phase: "call", mode: "timeout" },
      { phase: "initialize", mode: "cancel" },
      { phase: "initialize", mode: "timeout" },
    ]) {
      await t.test(`${phase}/${mode}`, async () => {
        await using caseCleanup = new AsyncDisposableStack();
        isolateEnv(caseCleanup, {
          Z_AI_MCP_TIMEOUT_MS:
            phase === "initialize" && mode === "timeout" ? exerciseTimeout : startupTimeout,
        });
        const serverName = `fixture-hold-${phase}-${mode}`;
        const caseLog = join(fixture.root, `${serverName}.log`);
        await writeFile(caseLog, "", { mode: 0o600 });
        const { session, errors } = await openBoundSession(caseCleanup, {
          cwd: fixture.root,
          agentDir: fixture.agentDir,
          additionalExtensionPaths: [PACKAGE_ROOT],
        });
        prepareVisionFixture(session, { serverName, logPath: caseLog });

        const controller = new AbortController();
        const marker = `hold-offline-fetch-${phase}-${mode}`;
        const pending = invokeTool(
          session,
          "z_ai_vision",
          {
            action: "analyze_image",
            image_source: image,
            prompt: marker,
          },
          controller.signal,
          (update) => {
            // Arm the short call timeout only after MCP initialization succeeds.
            if (
              phase === "call" &&
              mode === "timeout" &&
              textContent(update).startsWith("Calling ")
            ) {
              process.env["Z_AI_MCP_TIMEOUT_MS"] = exerciseTimeout;
            }
          },
        );
        const rejected = assert.rejects(pending, /cancelled|timed out/i);
        const pid = await waitForMarkerPid(
          caseLog,
          phase === "initialize"
            ? `OFFLINE_INITIALIZE_STARTED ${serverName}`
            : `OFFLINE_FETCH_STARTED ${marker}`,
        );
        const owner = getActiveServers(session.sessionManager).find(
          (entry) => entry.id === "vision",
        );
        assert.ok(owner !== undefined);

        process.env["Z_AI_MCP_TIMEOUT_MS"] = startupTimeout;
        const next = invokeTool(
          session,
          "z_ai_vision",
          {
            action: "analyze_image",
            image_source: image,
            prompt: "Next explicit request",
          },
          undefined,
          (update) => {
            if (textContent(update).startsWith("Calling ")) {
              assert.throws(
                () => process.kill(pid, 0),
                { code: "ESRCH" },
                "old child exits before the next queued request starts",
              );
            }
          },
        );
        if (mode === "cancel") {
          controller.abort();
        }
        const [, result] = await Promise.all([rejected, next]);
        const receipt = /** @type {unknown} */ (JSON.parse(textContent(result)));
        assert.ok(isRecord(receipt));
        assert.notEqual(receipt["pid"], pid);
        assert.equal(owner.lastError, undefined);
        assert.deepEqual(errors, []);
      });
    }
  },
);
