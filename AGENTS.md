# pi-zai-mcp

## Overview

Unofficial Pi package exposing four curated Z.AI MCP tools (`z_ai_search`, `z_ai_reader`, `z_ai_zread`, `z_ai_vision`) across split extension entrypoints plus `/zai-mcp-status`. Install with `pi install npm:pi-zai-mcp` on official Pi or Fitch Pi 1.9.0+. The npm package ships TypeScript sources, not a standalone MCP client or a model provider.

Apple Silicon macOS, Linux, and Android/Termux are actively tested. Windows (`win32`) is supported on a best-effort basis and is not tested in CI. Please file an issue or open a PR if you hit a Windows bug.

## Architecture and code map

- `package.json#pi.extensions` lists five independent resources. Four `extensions/zai-mcp-*.ts` entrypoints call `src/index.ts:registerZaiMcpServer`; `extensions/zai-mcp-status.ts` calls `registerZaiMcpStatusCommand`. `src/runtime-state.ts` shares the active server registry by session across these entrypoints.
- `src/index.ts` owns registration and execution. `src/register-tool.ts:createRegistrar` binds Pi tools; `src/curated-tools.ts` defines schemas, guidance and renderers. `src/tools.ts` shapes upstream arguments.
- `src/auth.ts` selects credentials and platform. `src/servers.ts` defines service routes and vision child settings. `src/connections.ts` owns lazy MCP v2 client initialization, per-server FIFO queues, cancellation and shutdown. Search, reader and Zread use HTTP; vision runs a local stdio child that sends visual inputs to the provider. Keep the default `initialize` handshake compatible with the vendor's v1 server.
- `src/vision-fetch.mjs` adapts reasoning effort in the child only. `src/output.ts` bounds previews and saves full text where private permissions are supported.

## Documentation map

- Human: [README](README.md), [tool and configuration reference](docs/reference.md), [GLM setup](docs/glm-setup.md).
- Agent (contributor/explorer): [development, dependency overrides and releases](docs/development.md).
- Agent (runtime): tool guidance in `src/curated-tools.ts`; no bundled prompts or skills.

## Invariants and gotchas

- Follow the [Agentic Engineering Baseline](https://fitchhub.com/standards/agent-baseline.md).
- Never automatically replay failed or cancelled tool calls. Isolate the vision child's credentials, environment and working directory. Keep status scoped to the active session.
- Only run `npm publish` when `pi-zai-mcp` is already published on the `fitchmultz` npm account; otherwise commit and push without publishing.
- Keep the tested Pi floor in [`docs/reference.md`](docs/reference.md) and keep `@earendil-works/pi-*` and `typebox` as optional `*` peers owned by the host.
- Follow the [current Strict Oxlint and Oxfmt standard](https://fitchhub.com/standards/oxlint-oxfmt.md) and the [repository adoption record](docs/development.md#strict-oxlint-and-oxfmt). Every JS and TS file is checked (`checkJs: true`, `test/quality-language.test.mjs`). Register each approved next-line directive and its exact operation in `scripts/check-lint-directives.mjs` and `docs/development.md`.
- npm excludes `docs/`, `.github/` and `AGENTS.md`. Use absolute links and raw image URLs in the README.

## Verification

- `test/unit-contracts.test.mjs` owns prompt metadata, argument shaping, truncation/summarization, vision server/adapter settings, and connection cancellation races. `test/native-http.test.mjs` owns `ModelRegistry` auth precedence, split-resource loading, loopback HTTP MCP, redaction/spills, and multi-session isolation. `test/native-vision.test.mjs` owns real offline vision-child credential/cwd/stderr isolation and cancel/timeout child retirement.
- Fast: `npm run format:check`, `npm run test:unit`, `npm run check:static` or `npm run check:runtime`.
- Full: run `npm run format && npm run ci` (`ci` runs `check` = `check:static && check:runtime`, which `check:compat` aliases, plus `npm audit --omit=dev`).
