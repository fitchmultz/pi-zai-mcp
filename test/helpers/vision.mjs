import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { getActiveServers } from "../../src/runtime-state.ts";
import { isRecord } from "../../src/tools.ts";
import {
  createNativeFixture,
  invokeTool,
  openBoundSession,
  textContent,
} from "./native-harness.mjs";

export const VISION_EXTENSION_PATH = fileURLToPath(
  new URL("../../extensions/zai-mcp-vision.ts", import.meta.url),
);
export const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aONsAAAAASUVORK5CYII=",
  "base64",
);
const VISION_FIXTURE_TIMEOUT_MS = 20_000;

/**
 * Prepends the offline preload fixture to the active vision server's stdio arguments.
 * @param {import("./native-harness.mjs").NativeSession} session
 * @param {Readonly<{ serverName?: string; logPath?: string }>} [options]
 * @returns {void}
 */
export function prepareVisionFixture(session, options = {}) {
  const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "vision");
  assert.ok(owner?.kind === "stdio");
  const preloadUrl = new URL("../fixtures/vision-offline.mjs", import.meta.url);
  if (options.serverName !== undefined) {
    preloadUrl.searchParams.set("serverName", options.serverName);
  }
  if (options.logPath !== undefined) {
    preloadUrl.searchParams.set("logPath", options.logPath);
  }
  owner.args.unshift("--import", preloadUrl.href);
}

/**
 * Invokes z_ai_vision and parses the JSON receipt produced by the offline fetch interceptor.
 * @param {import("./native-harness.mjs").NativeSession} session
 * @param {Readonly<Record<string, string>>} args
 * @param {AbortSignal} [signal]
 * @param {(result: Readonly<{content: readonly Readonly<{type: string; text?: string}>[]}>) => void} [onUpdate]
 * @returns {Promise<Readonly<Record<string, unknown>>>}
 */
export async function invokeVisionReceipt(session, args, signal, onUpdate) {
  const result = await invokeTool(session, "z_ai_vision", args, signal, onUpdate);
  const receipt = /** @type {unknown} */ (JSON.parse(textContent(result)));
  assert.ok(isRecord(receipt));
  return receipt;
}

/**
 * Polls the fixture log until the child records its PID or the deadline expires.
 * @param {string} file
 * @param {string} marker
 * @returns {Promise<number>}
 */
async function waitForMarkerPid(file, marker) {
  const pattern = new RegExp(`${RegExp.escape(marker)} pid=(\\d+)`);
  const deadline = Date.now() + VISION_FIXTURE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const match = pattern.exec(await readFile(file, "utf8"))?.[1];
    if (match !== undefined) {
      return Number(match);
    }
    await delay(25);
  }
  throw new Error(`Offline fixture did not reach ${marker}`);
}

/**
 * Verifies a cancelled or timed-out vision child exits before the next queued request starts.
 * @param {Readonly<{ phase: "call" | "initialize"; mode: "cancel" | "timeout"; timeoutMs?: number }>} options
 * @returns {Promise<void>}
 */
export async function assertVisionChildRetires({ phase, mode, timeoutMs }) {
  const startupTimeout = String(VISION_FIXTURE_TIMEOUT_MS);
  const exerciseTimeout = timeoutMs === undefined ? undefined : String(timeoutMs);
  await using cleanup = new AsyncDisposableStack();
  const fixture = await createNativeFixture(cleanup, {
    Z_AI_API_KEY: "synthetic-zai-credential",
    Z_AI_MCP_TIMEOUT_MS:
      phase === "initialize" && mode === "timeout" ? exerciseTimeout : startupTimeout,
  });
  const image = join(fixture.root, "image.png");
  const serverName = `fixture-hold-${phase}-${mode}`;
  const caseLog = join(fixture.root, `${serverName}.log`);
  await Promise.all([writeFile(image, TINY_PNG), writeFile(caseLog, "", { mode: 0o600 })]);

  const { session, errors } = await openBoundSession(cleanup, {
    cwd: fixture.root,
    agentDir: fixture.agentDir,
    additionalExtensionPaths: [VISION_EXTENSION_PATH],
  });
  prepareVisionFixture(session, { serverName, logPath: caseLog });

  const controller = new AbortController();
  const marker = `hold-offline-fetch-${phase}-${mode}`;
  const pending = invokeTool(
    session,
    "z_ai_vision",
    { action: "analyze_image", image_source: image, prompt: marker },
    controller.signal,
    (update) => {
      if (
        phase === "call" &&
        mode === "timeout" &&
        exerciseTimeout !== undefined &&
        textContent(update).startsWith("Calling ")
      ) {
        process.env["Z_AI_MCP_TIMEOUT_MS"] = exerciseTimeout;
      }
    },
  );
  const rejected = assert.rejects(pending, mode === "cancel" ? /cancelled/i : /timed out/i);
  const pid = await waitForMarkerPid(
    caseLog,
    phase === "initialize"
      ? `OFFLINE_INITIALIZE_STARTED ${serverName}`
      : `OFFLINE_FETCH_STARTED ${marker}`,
  );
  const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "vision");
  assert.ok(owner !== undefined);

  if (mode === "timeout") {
    process.env["Z_AI_MCP_TIMEOUT_MS"] = startupTimeout;
  }
  let verifiedExitBeforeConnect = false;
  const next = invokeVisionReceipt(
    session,
    { action: "analyze_image", image_source: image, prompt: "Next explicit request" },
    undefined,
    (update) => {
      if (textContent(update).startsWith("Connecting to ")) {
        assert.throws(
          () => process.kill(pid, 0),
          { code: "ESRCH" },
          "old child exits before the next queued request starts connecting",
        );
        verifiedExitBeforeConnect = true;
      }
    },
  );
  if (mode === "cancel") {
    controller.abort();
  }
  const [, receipt] = await Promise.all([rejected, next]);
  assert.equal(verifiedExitBeforeConnect, true);
  assert.notEqual(receipt["pid"], pid);
  assert.equal(owner.lastError, undefined);
  assert.deepEqual(errors, []);
}
