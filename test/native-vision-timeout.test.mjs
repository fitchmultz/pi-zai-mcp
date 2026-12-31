import { test as nodeTest } from "node:test";
import { assertVisionChildRetires } from "./helpers/vision.mjs";

// Warm parent MCP client modules before arming initialize timeout so cold imports do not consume the budget.
await Promise.all([
  import("@modelcontextprotocol/client"),
  import("@modelcontextprotocol/client/stdio"),
]);

nodeTest("vision call timeout retires the child before the next queued request", () =>
  assertVisionChildRetires({ phase: "call", mode: "timeout", timeoutMs: 1_500 }),
);

nodeTest("vision initialize timeout retires the child before the next queued request", () =>
  assertVisionChildRetires({ phase: "initialize", mode: "timeout", timeoutMs: 4_000 }),
);
