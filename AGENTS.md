# pi-zai-mcp

## Overview

Unofficial Pi package exposing four curated Z.AI MCP tools (`z_ai_search`, `z_ai_reader`, `z_ai_zread`, `z_ai_vision`) across split extension entrypoints plus `/zai-mcp-status`. Install with `pi install npm:pi-zai-mcp` on [supported Pi hosts](docs/reference.md). The npm package ships TypeScript sources, not a standalone MCP client or a model provider.

Apple Silicon macOS, Linux, and Android/Termux are actively tested. Windows (`win32`) is supported on a best-effort basis and is not tested in CI. Please file an issue or open a PR if you hit a Windows bug.

## Architecture and code map

- `package.json#pi.extensions` lists five independent resources. Four `extensions/zai-mcp-*.ts` entrypoints call `src/index.ts:registerZaiMcpServer`; `extensions/zai-mcp-status.ts` calls `registerZaiMcpStatusCommand`. `src/runtime-state.ts` shares the active server registry by session across these entrypoints.
- `src/index.ts` owns registration and execution. `src/register-tool.ts:createRegistrar` binds Pi tools; `src/curated-tools.ts` defines schemas, guidance and renderers. `src/tools.ts` shapes upstream arguments.
- `src/auth.ts` selects credentials and platform. `src/servers.ts` defines service routes and vision child settings. `src/connections.ts` owns lazy MCP v2 client initialization, per-server FIFO queues, cancellation and shutdown. Search, reader and Zread use HTTP; vision runs a local stdio child that sends visual inputs to the provider. Keep the default `initialize` handshake compatible with the vendor's v1 server.
- `src/vision-models.mjs` defines the shared default GLM vision model set. `src/vision-fetch.mjs` adapts reasoning effort in the child only. `src/output.ts` bounds previews and saves full text where private permissions are supported.

## Documentation map

- Human: [README](README.md), [tool and configuration reference](docs/reference.md), [GLM setup](docs/glm-setup.md).
- Agent (contributor/explorer): [development, dependency overrides and releases](docs/development.md).
- Agent (runtime): tool guidance in `src/curated-tools.ts`; no bundled prompts or skills.

## Invariants and gotchas

- Before writing new code, search the repository for existing functions that already do what you need, and call them instead of writing your own.
- Follow the [Agentic Engineering Baseline](https://fitchhub.com/standards/agent-baseline.md) and [Strict Oxlint and Oxfmt](https://fitchhub.com/standards/oxlint-oxfmt.md). Pinned versions and standing waivers live in [`.fitchhub/standards-record.json`](.fitchhub/standards-record.json); see [docs/development.md](docs/development.md#strict-oxlint-and-oxfmt).
- Never automatically replay failed or cancelled tool calls. Isolate the vision child's credentials, environment and working directory. Keep status scoped to the active session.
- Publish only through the trusted automatic npm release workflow. Update all shared qualification, versioning, and release workflow pins together to one reviewed commit.
- Keep the tested Pi floor in [`docs/reference.md`](docs/reference.md) and keep `@earendil-works/pi-*` and `typebox` as optional `*` peers owned by the host.
- Every JS and TS file is typechecked and linted (`checkJs: true`, `test/quality-language.test.mjs`). `scripts/check-lint-directives.mjs` restricts inline lint suppressions to standalone single-rule `// oxlint-disable-next-line <rule> -- <specific reason>` comments and limits compiler suppressions to described `@ts-expect-error` assertions in dedicated `*.test-d` or `*.spec-d` type-test files.
- `tools/check-size.sh`, `tools/check-waivers.mjs --probe`, `scripts/check-workflow-pins.mjs`, and `scripts/check-packed-consumer.mjs` enforce file-size caps, standing-waiver validity, GitHub Actions SHA pinning, and packed-tarball consumer integrity.
- npm excludes `docs/`, `.github/`, `.fitchhub/`, `tools/`, `scripts/`, `test/`, and `AGENTS.md`. Use absolute links and raw image URLs in the README.

## Verification

- `test/unit-contracts.test.mjs` owns prompt metadata, argument shaping, truncation/summarization, vision server/adapter settings, and connection cancellation races. `test/native-http.test.mjs` owns `ModelRegistry` auth precedence, split-resource loading, loopback HTTP MCP, redaction/spills, and multi-session isolation. `test/native-vision.test.mjs` owns real offline vision-child credential/cwd/stderr isolation and cancel/timeout child retirement.
- Baseline gates: `tools/check-size.sh --root . --record .fitchhub/standards-record.json`, `node tools/check-waivers.mjs --probe`, `node scripts/check-workflow-pins.mjs`, `node scripts/check-packed-consumer.mjs`, and `node scripts/check-lint-directives.mjs`.
- Fast: `npm run format:check`, `npm run test:unit`, `npm run check:static` or `npm run check:runtime`.
- Full: run `npm run format && npm run ci` (`ci` runs `check` = `check:static && check:runtime`, which `check:compat` aliases, plus `npm audit --omit=dev`).
