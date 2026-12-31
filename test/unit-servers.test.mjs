import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { test as nodeTest } from "node:test";
import { createServer, httpServerUrl, visionCompletionsUrl } from "../src/servers.ts";
import { isolateEnv } from "./helpers/env.mjs";

nodeTest(
  "httpServerUrl and visionCompletionsUrl resolve global, China, mode-override, and custom routes",
  () => {
    assert.equal(httpServerUrl("search", "ZAI"), "https://api.z.ai/api/mcp/web_search_prime/mcp");
    assert.equal(httpServerUrl("zread", "ZHIPU"), "https://open.bigmodel.cn/api/mcp/zread/mcp");
    assert.equal(visionCompletionsUrl({}, "ZAI"), "https://api.z.ai/api/paas/v4/chat/completions");
    assert.equal(
      visionCompletionsUrl({}, "ZHIPU"),
      "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    );
    assert.equal(
      visionCompletionsUrl({ Z_AI_MODE: "ZAI" }, "ZHIPU"),
      "https://api.z.ai/api/paas/v4/chat/completions",
    );
    assert.equal(
      visionCompletionsUrl(
        { PLATFORM_MODE: "CUSTOM", Z_AI_BASE_URL: "https://vision.example.test/v4///" },
        "ZAI",
      ),
      "https://vision.example.test/v4/chat/completions",
    );
    assert.equal(
      visionCompletionsUrl({ PLATFORM_MODE: "CUSTOM", Z_AI_BASE_URL: "" }, "ZAI"),
      "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    );
  },
);

nodeTest(
  "createServer vision isolates child env and validates default-model reasoning effort",
  (t) => {
    isolateEnv(t, {
      ANTHROPIC_AUTH_TOKEN: "unrelated-secret",
      OPENAI_API_KEY: "other-secret",
      NODE_OPTIONS: "--no-warnings",
      Z_AI_VISION_MODEL: undefined,
      Z_AI_VISION_MODEL_TEMPERATURE: undefined,
      Z_AI_VISION_MODEL_TOP_P: undefined,
      Z_AI_VISION_REASONING_EFFORT: undefined,
      Z_AI_MODE: undefined,
      PLATFORM_MODE: undefined,
      Z_AI_BASE_URL: undefined,
    });

    const vision = createServer("vision");
    assert.equal(vision.kind, "stdio");
    const [flag, preload, entry] = vision.args;
    assert.equal(flag, "--import");
    assert.equal(preload, new URL("../src/vision-fetch.mjs", import.meta.url).href);
    assert.match(preload, /^file:\/\//u);
    assert.ok(entry !== undefined && isAbsolute(entry));
    assert.equal(vision.env["Z_AI_VISION_MODEL_TEMPERATURE"], "1");
    assert.equal(vision.env["Z_AI_VISION_MODEL_TOP_P"], "0.95");
    assert.equal(vision.env["ANTHROPIC_AUTH_TOKEN"], undefined);
    assert.equal(vision.env["OPENAI_API_KEY"], undefined);
    assert.equal(vision.env["NODE_OPTIONS"], undefined);

    process.env["Z_AI_VISION_MODEL"] = "glm-5.3-flashx";
    process.env["Z_AI_VISION_REASONING_EFFORT"] = "low";
    const flashx = createServer("vision");
    assert.equal(flashx.kind, "stdio");
    assert.equal(flashx.env["Z_AI_VISION_REASONING_EFFORT"], "low");
    assert.equal(flashx.env["Z_AI_VISION_MODEL_TEMPERATURE"], "1");

    process.env["Z_AI_VISION_MODEL"] = "glm-5.3-custom";
    process.env["Z_AI_VISION_REASONING_EFFORT"] = "invalid-ignored-for-custom-model";
    const custom = createServer("vision");
    assert.equal(custom.kind, "stdio");
    assert.equal(custom.env["Z_AI_VISION_REASONING_EFFORT"], undefined);
    assert.equal(custom.env["Z_AI_VISION_MODEL_TEMPERATURE"], undefined);
    assert.equal(custom.env["Z_AI_VISION_MODEL_TOP_P"], undefined);

    process.env["Z_AI_VISION_MODEL"] = "glm-5.3-flash";
    process.env["Z_AI_VISION_REASONING_EFFORT"] = "unsupported";
    assert.throws(
      () => createServer("vision"),
      /Z_AI_VISION_REASONING_EFFORT must be one of: low, high, max\./,
    );
  },
);

nodeTest(
  "vision-fetch preload injects reasoning effort only for matching endpoint and default GLM models",
  async (t) => {
    const targetUrl = "https://api.z.ai/api/paas/v4/chat/completions";
    isolateEnv(t, {
      Z_AI_VISION_CHAT_COMPLETIONS_URL: targetUrl,
      Z_AI_VISION_REASONING_EFFORT: "max",
    });
    /** @type {{url: string; body: unknown}[]} */
    const calls = [];
    const originalFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (input, init) => {
      let url;
      if (typeof input === "string") {
        url = input;
      } else if (input instanceof URL) {
        url = input.href;
      } else {
        url = input.url;
      }
      const body = init?.body;
      assert.ok(typeof body === "string");
      calls.push({ url, body: JSON.parse(body) });
      return new Response("{}");
    };

    await import("../src/vision-fetch.mjs");

    for (const [url, model] of /** @type {const} */ ([
      [targetUrl, "glm-5.3-flash"],
      [targetUrl, "glm-5.3-custom"],
      ["https://other.example/chat/completions", "glm-5.3-flash"],
    ])) {
      await fetch(url, {
        method: "POST",
        body: JSON.stringify({ model, thinking: { type: "enabled" } }),
      });
    }

    assert.deepEqual(calls, [
      {
        url: targetUrl,
        body: { model: "glm-5.3-flash", thinking: { type: "enabled" }, reasoning_effort: "max" },
      },
      {
        url: targetUrl,
        body: { model: "glm-5.3-custom", thinking: { type: "enabled" } },
      },
      {
        url: "https://other.example/chat/completions",
        body: { model: "glm-5.3-flash", thinking: { type: "enabled" } },
      },
    ]);
  },
);
