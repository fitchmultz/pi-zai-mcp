import { test as nodeTest } from "node:test";
import { assertVisionChildRetires } from "./helpers/vision.mjs";

nodeTest("vision call cancellation retires the child before the next queued request", () =>
  assertVisionChildRetires({ phase: "call", mode: "cancel" }),
);

nodeTest("vision initialize cancellation retires the child before the next queued request", () =>
  assertVisionChildRetires({ phase: "initialize", mode: "cancel" }),
);
