# pi-zai-mcp

Apple Silicon macOS, Linux, and Android/Termux are actively tested. Windows (`win32`) is supported on a best-effort basis and is not tested in CI. Please file an issue or open a PR if you hit a Windows bug.

Unofficial Pi package exposing four curated Z.AI MCP tools (`z_ai_search`, `z_ai_reader`, `z_ai_zread`, `z_ai_vision`) across split extension entrypoints plus `/zai-mcp-status`.

## Package and release boundaries

- Only run `npm publish` when `pi-zai-mcp` is already published on the `fitchmultz` npm account; otherwise commit and push without publishing.
- Keep the tested Pi floor in [`docs/reference.md`](docs/reference.md) and keep `@earendil-works/pi-*` and `typebox` as optional `*` peers owned by the host.

## Architecture and test ownership

- `src/index.ts` owns curated registration and execution; `src/connections.ts` owns lazy MCP initialization, per-server FIFO queues, cancellation, and shutdown disposal. Never automatically replay failed or cancelled tool calls.
- `test/native-runtime.test.mjs` owns split-resource loading, loopback HTTP MCP, real offline vision-child credential/cwd/stderr isolation, and reload/shutdown. `scripts/smoke.mjs` owns prompt metadata, argument shaping, auth precedence, and cancellation races.
- Every JS and TS file is checked (`checkJs: true`, `test/quality-language.test.mjs`). Single-site `// oxlint-disable-next-line <rule> -- QX-ID: <reason>` directives must be registered in `scripts/check-lint-directives.mjs` and `docs/development.md`.
- Run `npm run format`, `npm run check` (`check:compat`), and `npm run ci` (`npm audit --omit=dev`) before finishing.
