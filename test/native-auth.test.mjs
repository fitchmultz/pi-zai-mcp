import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { InMemoryModelsStore } from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { getServiceAuth, hasApiKeySource } from "../src/auth.ts";
import { isolateEnv } from "./helpers/env.mjs";

/**
 * @param {AsyncDisposableStack} cleanup
 * @param {string} root
 * @param {string} name
 * @param {Readonly<Record<string, unknown>>} auth
 * @param {Readonly<Record<string, unknown>>} [models]
 */
async function createAuthRegistry(cleanup, root, name, auth, models) {
  const agentDir = join(root, name);
  await mkdir(agentDir, { recursive: true });
  process.env["PI_CODING_AGENT_DIR"] = agentDir;
  await writeFile(join(agentDir, "auth.json"), JSON.stringify(auth), "utf8");
  if (models !== undefined) {
    await writeFile(join(agentDir, "models.json"), JSON.stringify(models), "utf8");
  }
  const runtime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
    modelsStore: new InMemoryModelsStore(),
    allowModelNetwork: false,
  });
  cleanup.defer(() => runtime.dispose());
  return new ModelRegistry(runtime);
}

/** @param {string} baseUrl @param {string} id */
const providerModel = (baseUrl, id) => ({ baseUrl, api: "openai-completions", models: [{ id }] });

nodeTest(
  "ModelRegistry resolves env precedence, China/custom Z.AI providers, and lazy !command auth",
  async () => {
    await using cleanup = new AsyncDisposableStack();
    const root = await mkdtemp(join(tmpdir(), "pi-zai-mcp-auth-"));
    cleanup.defer(() => rm(root, { recursive: true, force: true }));
    isolateEnv(cleanup, {
      Z_AI_API_KEY: undefined,
      ZAI_API_KEY: undefined,
      ZAI_CODING_CN_API_KEY: undefined,
    });

    const zaiRegistry = await createAuthRegistry(cleanup, root, "zai", {
      zai: { type: "api_key", key: "$ZAI_FROM_AUTH", env: { ZAI_FROM_AUTH: "stored-key" } },
    });
    assert.deepEqual(await getServiceAuth(zaiRegistry), { key: "stored-key", platform: "ZAI" });
    process.env["Z_AI_API_KEY"] = " \t ";
    assert.deepEqual(await getServiceAuth(zaiRegistry), { key: "stored-key", platform: "ZAI" });
    process.env["ZAI_API_KEY"] = " \tbEaReR\tdummy-fallback-key ";
    assert.deepEqual(await getServiceAuth(zaiRegistry), {
      key: "dummy-fallback-key",
      platform: "ZAI",
    });
    process.env["Z_AI_API_KEY"] = "env-key";
    assert.deepEqual(await getServiceAuth(zaiRegistry), { key: "env-key", platform: "ZAI" });

    delete process.env["Z_AI_API_KEY"];
    delete process.env["ZAI_API_KEY"];
    const cnRegistry = await createAuthRegistry(cleanup, root, "cn", {
      "zai-coding-cn": { type: "api_key", key: "cn-stored-key" },
    });
    assert.deepEqual(await getServiceAuth(cnRegistry), { key: "cn-stored-key", platform: "ZHIPU" });
    process.env["ZAI_CODING_CN_API_KEY"] = "cn-env-key";
    assert.deepEqual(await getServiceAuth(cnRegistry), { key: "cn-env-key", platform: "ZHIPU" });
    delete process.env["ZAI_CODING_CN_API_KEY"];

    const customRegistry = await createAuthRegistry(
      cleanup,
      root,
      "custom",
      {
        "evil-zai-host": { type: "api_key", key: "evil-key" },
        "my-zai-proxy": { type: "api_key", key: "custom-zai-key" },
        unrelated: { type: "api_key", key: "not-zai" },
      },
      {
        providers: {
          "evil-zai-host": providerModel("https://api.z.ai.evil/v1", "glm-5.2"),
          "my-zai-proxy": providerModel("https://open.bigmodel.cn/api/paas/v4", "glm-5.2"),
          unrelated: providerModel("https://api.example.com/v1", "gpt-4o"),
        },
      },
    );
    assert.deepEqual(await getServiceAuth(customRegistry), {
      key: "custom-zai-key",
      platform: "ZHIPU",
    });

    const marker = join(root, "cmd", "command-ran");
    await assert.rejects(() => access(marker));
    const cmdRegistry = await createAuthRegistry(cleanup, root, "cmd", {
      zai: {
        type: "api_key",
        key: `!node -e ${JSON.stringify(`require("node:fs").appendFileSync(${JSON.stringify(marker)}, "x"); process.stdout.write("command-key")`)}`,
      },
    });
    const hostRefreshRuns = await readFile(marker, "utf8");
    assert.equal(hasApiKeySource(cmdRegistry), true);
    assert.equal(await readFile(marker, "utf8"), hostRefreshRuns);
    assert.deepEqual(await getServiceAuth(cmdRegistry), { key: "command-key", platform: "ZAI" });
    assert.deepEqual(await getServiceAuth(cmdRegistry), { key: "command-key", platform: "ZAI" });
    assert.equal(await readFile(marker, "utf8"), "x");
  },
);
