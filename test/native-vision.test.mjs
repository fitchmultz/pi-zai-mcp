import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test as nodeTest } from "node:test";
import { createNativeFixture, openBoundSession, invokeTool } from "./helpers/native-harness.mjs";
import {
  invokeVisionReceipt,
  prepareVisionFixture,
  TINY_PNG,
  VISION_EXTENSION_PATH,
} from "./helpers/vision.mjs";

nodeTest(
  "real offline vision child drains stderr, isolates env/logs, injects reasoning effort, and handles media sources",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const fixture = await createNativeFixture(cleanup, {
      Z_AI_API_KEY: " \tbEaReR\tsynthetic-zai-credential ",
      SERVER_NAME: "fixture-flood-stderr",
      ANTHROPIC_AUTH_TOKEN: "synthetic-unrelated-secret",
      OPENAI_API_KEY: "synthetic-other-secret",
      NODE_OPTIONS: "--no-warnings",
      Z_AI_VISION_MODEL_MAX_TOKENS: "42",
      Z_AI_BASE_URL: "https://api.z.ai/api/coding/paas/v4",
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
      additionalExtensionPaths: [VISION_EXTENSION_PATH],
    });
    prepareVisionFixture(session);

    const primary = await invokeVisionReceipt(session, {
      action: "analyze_image",
      image_source: `@${basename(image)}`,
      prompt: "Report the intercepted offline request",
    });
    assert.equal(
      primary["keyHash"],
      createHash("sha256").update("synthetic-zai-credential").digest("hex"),
    );
    assert.equal(primary["authorizationMatchesEnv"], true);
    assert.deepEqual(primary["unrelatedEnvironment"], []);
    assert.equal(primary["model"], "glm-5.3-flash");
    assert.deepEqual(primary["thinking"], { type: "enabled" });
    assert.equal(primary["reasoningEffort"], "high");
    assert.equal(primary["temperature"], 1);
    assert.equal(primary["topP"], 0.95);
    assert.equal(primary["maxTokens"], 42);
    assert.equal(primary["url"], "https://api.z.ai/api/paas/v4/chat/completions");
    assert.equal(primary["logPath"], fixture.logPath);
    const imageDataUrl = `data:image/png;base64,${TINY_PNG.toString("base64")}`;
    assert.deepEqual(primary["sources"], [imageDataUrl]);

    const literal = await invokeVisionReceipt(session, {
      action: "analyze_image",
      image_source: "@captures/error.png",
      prompt: "Preserve literal @-prefixed directory",
    });
    assert.deepEqual(literal["sources"], [
      `data:image/png;base64,${literalBytes.toString("base64")}`,
    ]);

    const diff = await invokeVisionReceipt(session, {
      action: "ui_diff_check",
      expected_image_source: "@image.png",
      actual_image_source: "@./image.png",
      prompt: "Compare offline inputs",
    });
    assert.deepEqual(diff["sources"], [imageDataUrl, imageDataUrl]);

    const video = await invokeVisionReceipt(session, {
      action: "analyze_video",
      video_source: "@clip.mp4",
      prompt: "Inspect offline media path",
    });
    assert.deepEqual(video["sources"], [`data:video/mp4;base64,${videoBytes.toString("base64")}`]);

    const remote = await invokeVisionReceipt(session, {
      action: "analyze_image",
      image_source: "HTTPS://public.example.invalid/fixture.png",
      prompt: "Preserve the remote URL",
    });
    assert.deepEqual(remote["sources"], ["HTTPS://public.example.invalid/fixture.png"]);

    delete process.env["SERVER_NAME"];
    delete process.env["Z_AI_API_KEY"];
    process.env["ZAI_CODING_CN_API_KEY"] = "synthetic-cn-credential";
    await session.reload();
    prepareVisionFixture(session);
    const cn = await invokeVisionReceipt(session, {
      action: "analyze_image",
      image_source: image,
      prompt: "Verify China vision endpoint",
    });
    assert.equal(cn["url"], "https://open.bigmodel.cn/api/paas/v4/chat/completions");

    delete process.env["ZAI_CODING_CN_API_KEY"];
    process.env["Z_AI_API_KEY"] = "your_api_key";
    await session.reload();
    prepareVisionFixture(session);
    await assert.rejects(
      () =>
        invokeTool(session, "z_ai_vision", {
          action: "analyze_image",
          image_source: image,
          prompt: "Must not borrow ANTHROPIC_AUTH_TOKEN",
        }),
      /Connection closed|Z_AI_API_KEY/,
    );

    assert.match(await readFile(fixture.logPath, "utf8"), /Report the intercepted offline request/);
    await assert.rejects(() => access(join(fixture.childHome, ".zai")), { code: "ENOENT" });
    assert.deepEqual(errors, []);
  },
);
