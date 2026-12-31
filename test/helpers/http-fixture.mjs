import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import {
  CallToolRequestSchema,
  InitializeRequestSchema,
  JSONRPCRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { getActiveServers } from "../../src/runtime-state.ts";
import { isRecord } from "../../src/tools.ts";
import { createNativeFixture, openBoundSession, PACKAGE_ROOT } from "./native-harness.mjs";

export const SEARCH_KEY = "synthetic-fixture-search.token+1";
export const RAW_SEARCH_KEY = ` \tbEaReR\t${SEARCH_KEY} \t`;
const FALLBACK_KEY = "synthetic-fixture-fallback";
export const RAW_FALLBACK_KEY = ` Bearer\t${FALLBACK_KEY} `;
const CREDENTIAL_ECHO = `${RAW_SEARCH_KEY} / ${SEARCH_KEY} / ${JSON.stringify(RAW_SEARCH_KEY)} / ${RAW_FALLBACK_KEY} / ${FALLBACK_KEY}`;

/** @typedef {import("node:http").IncomingMessage} FixtureRequest */
/** @typedef {import("node:http").ServerResponse} FixtureResponse */
/** @typedef {import("@modelcontextprotocol/sdk/types.js").CallToolRequest["params"]} CallParams */
/** @typedef {import("./native-harness.mjs").BoundSession} BoundSession */
/** @typedef {import("./native-harness.mjs").NativeFixture} NativeFixture */
/** @typedef {import("./native-harness.mjs").NativeSession} NativeSession */
/** @typedef {Readonly<{auth: string | undefined; path: string | undefined; sessionId: string; params: Readonly<Pick<CallParams, "name"> & {arguments?: Readonly<NonNullable<CallParams["arguments"]>> | undefined}>}>} HttpCall */
/** @typedef {Readonly<{calls: readonly HttpCall[]; urls: readonly string[]; deletions: readonly FixtureRequest["headers"][]; initializations: () => number; terminations: () => number}>} HttpFixture */
/** @typedef {BoundSession & Readonly<{fixture: NativeFixture; http: HttpFixture}>} HttpSession */

/**
 * Asserts none of the provided raw or JSON-escaped secrets appear in the output.
 * @param {string} value
 * @param {readonly string[]} [secrets]
 * @returns {void}
 */
export function assertNoCredential(
  value,
  secrets = [SEARCH_KEY, RAW_SEARCH_KEY, FALLBACK_KEY, RAW_FALLBACK_KEY],
) {
  for (const secret of secrets) {
    assert.ok(!value.includes(secret) && !value.includes(JSON.stringify(secret).slice(1, -1)));
  }
}

/**
 * Returns the active search server bound to the given session.
 * @param {NativeSession} session
 * @returns {import("../../src/servers.ts").ManagedServer}
 */
export function searchOwner(session) {
  const owner = getActiveServers(session.sessionManager).find((entry) => entry.id === "search");
  assert.ok(owner !== undefined);
  return owner;
}

/** @param {unknown} query */
function searchFixtureResult(query) {
  switch (query) {
    case "mirrored-result": {
      // Either representation fits in the preview, but concatenating them would spill.
      const body = "a".repeat(28_000);
      return {
        content: [{ type: "text", text: JSON.stringify({ source: "fixture", body }) }],
        structuredContent: { body, source: "fixture" },
      };
    }
    case "large-output":
      return {
        content: Array.from({ length: 160_000 }, () => ({
          type: "text",
          text: "private search result",
        })),
      };
    case "spill-result":
      return { content: [{ type: "text", text: "private".repeat(10_000) }] };
    case "fixture-error":
      return { isError: true, content: [{ type: "text", text: "Owned service failure" }] };
    case "large-error":
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `${CREDENTIAL_ECHO}${"private MCP error".repeat(6000)}${CREDENTIAL_ECHO}`,
          },
        ],
      };
    case "credential-echo":
      return { content: [{ type: "text", text: CREDENTIAL_ECHO }] };
    default:
      return { content: [{ type: "text", text: "Local search result" }] };
  }
}

/** @param {FixtureRequest} req */
async function readJsonBody(req) {
  /** @type {Buffer[]} */
  const chunks = [];
  for await (const chunk of req) {
    assert.ok(Buffer.isBuffer(chunk));
    chunks.push(chunk);
  }
  const parsed = /** @type {unknown} */ (JSON.parse(Buffer.concat(chunks).toString()));
  assert.ok(isRecord(parsed));
  return parsed;
}

/**
 * Starts a loopback HTTP MCP fixture and redirects Z.AI/BigModel fetch calls to it.
 * @param {AsyncDisposableStack} cleanup
 * @returns {Promise<HttpFixture>}
 */
export async function startHttpMcpFixture(cleanup) {
  /** @type {HttpCall[]} */
  const calls = [];
  /** @type {string[]} */
  const urls = [];
  let initializations = 0;
  /** @type {FixtureRequest["headers"][]} */
  const deletions = [];

  /** @param {FixtureRequest} req @param {FixtureResponse} res */
  async function handle(req, res) {
    if (req.method === "DELETE") {
      deletions.push(req.headers);
      res.writeHead(200).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    const rawMessage = await readJsonBody(req);
    if (rawMessage["id"] === undefined) {
      if (rawMessage["method"] === "notifications/initialized") {
        if (req.headers.authorization === "Bearer synthetic-stalled-notification") {
          return;
        }
        if (req.headers.authorization === "Bearer synthetic-failed-notification") {
          res.writeHead(500).end("Fixture refused initialized notification");
          return;
        }
      }
      res.writeHead(202).end();
      return;
    }
    const message = JSONRPCRequestSchema.parse(rawMessage);
    let result;
    if (message.method === "initialize") {
      initializations += 1;
      if (req.headers.authorization === "Bearer synthetic-init-rejection") {
        res.writeHead(401).end(`fixture rejected ${req.headers.authorization}`);
        return;
      }
      const { protocolVersion } = InitializeRequestSchema.parse(message).params;
      result = {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fixture", version: "1" },
      };
    } else {
      const call = CallToolRequestSchema.parse(message);
      calls.push({
        auth: req.headers.authorization,
        path: req.url,
        sessionId: String(req.headers["mcp-session-id"]),
        params: call.params,
      });
      const query = call.params.arguments?.["search_query"];
      if (query === "stalled-call") {
        return;
      }
      if (query === "expired-session") {
        res.writeHead(404).end("Owned expired MCP session");
        return;
      }
      if (query === "http-error" || query === "large-http-error") {
        const body =
          query === "http-error"
            ? `Owned HTTP failure: ${CREDENTIAL_ECHO}`
            : `${CREDENTIAL_ECHO}${"private HTTP error".repeat(6000)}${CREDENTIAL_ECHO}`;
        res.writeHead(500).end(body);
        return;
      }
      result = searchFixtureResult(query);
    }
    res.writeHead(200, {
      "content-type": "application/json",
      "mcp-session-id": `fixture-session-${initializations}`,
    });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  }

  const server = createHttpServer((req, res) => {
    handle(req, res).catch(
      /** @param {unknown} error */ (error) => {
        res.writeHead(500).end(error instanceof Error ? error.message : "Invalid fixture request");
      },
    );
  });
  cleanup.defer(() => {
    const closed = server[Symbol.asyncDispose]();
    server.closeAllConnections();
    return closed;
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  const originalFetch = globalThis.fetch;
  cleanup.defer(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (input, options) => {
    const url = input instanceof Request ? input.url : String(input);
    const target = new URL(url);
    assert.ok(target.hostname === "api.z.ai" || target.hostname === "open.bigmodel.cn");
    assert.match(target.pathname, /^\/api\/mcp\/(?:web_search_prime|web_reader|zread)\/mcp$/);
    urls.push(url);
    return originalFetch(`http://127.0.0.1:${address.port}${target.pathname}`, options);
  };
  return {
    calls,
    urls,
    deletions,
    initializations: () => initializations,
    terminations: () => deletions.length,
  };
}

/**
 * Opens one isolated native session wired to a loopback HTTP MCP fixture.
 * Defers session teardown after the fixture so shutdown DELETEs stay on loopback.
 * @param {AsyncDisposableStack} cleanup
 * @param {Readonly<Record<string, string | undefined>>} [extraEnv]
 * @returns {Promise<HttpSession>}
 */
export async function openHttpSession(cleanup, extraEnv = {}) {
  const fixture = await createNativeFixture(cleanup, extraEnv);
  const http = await startHttpMcpFixture(cleanup);
  const bound = await openBoundSession(cleanup, {
    cwd: fixture.root,
    agentDir: fixture.agentDir,
    additionalExtensionPaths: [PACKAGE_ROOT],
  });
  return { fixture, http, ...bound };
}
