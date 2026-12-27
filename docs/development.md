# Development and maintenance

[Back to the README](../README.md)

## Local setup

```bash
git clone https://github.com/fitchmultz/pi-zai-mcp.git
cd pi-zai-mcp
npm ci
export Z_AI_API_KEY="your_z_ai_api_key"
pi -e .
```

For isolated install-path checks without mutating another project's `.pi/settings.json`:

```bash
tmpdir="$(mktemp -d)" && cd "$tmpdir" && pi install -l /path/to/pi-zai-mcp
```

## Host compatibility

Apple Silicon macOS, Linux, and Android/Termux are actively tested. Windows (`win32`) is supported on a best-effort basis and is not tested in CI. Please file an issue or open a PR if you hit a Windows bug.

Tested against [supported Pi hosts](reference.md) (official Pi and `fitchmultz/pi`) on Node.js `>=24.22.3 <25 || >=26.13.1`. Host packages stay optional `*` peers so package managers do not hard-pin Pi.

## Verify this repo

```bash
npm run format
npm run check:static   # lint + directive policy, format:check, scope tests, unit contracts, pack dry-run
npm run check:runtime  # typecheck + native HTTP and offline vision runtime suites
npm run check          # check:static + check:runtime (aliased by check:compat)
npm run ci             # check + production npm audit --omit=dev
```

Run with an empty HOME/agent profile. `npm run check` (`check:compat`) exercises all five split extension resources, auth precedence, loopback HTTP MCP (bounded spill files, expired-session recovery without replay, `/zai-mcp-status`), and the real bundled vision child with intercepted `fetch` and denied network (credential/env isolation, `ctx.cwd` path resolution, stderr draining, and child exit before releasing the queue after cancel/timeout).

### Dependency security

- **Downstream consumer overrides:** `@z_ai/mcp-server@0.1.6` pins `@modelcontextprotocol/sdk@1.26.0` and Zod 3 (affected by [GHSA-6qxp-vccf-f47h](https://github.com/advisories/GHSA-6qxp-vccf-f47h) and [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5); note `@z_ai/mcp-server` uses stdio rather than the vulnerable OAuth client path). Root `overrides` in `package.json` patch git/root installs (`npm run ci` requires 0 root vulnerabilities), but npm consumers installing `pi-zai-mcp` as a dependency must place scoped overrides in their own root manifest (`.pi/npm/package.json` or `~/.pi/agent/npm/package.json`) until upstream updates:

```json
{
  "overrides": {
    "@z_ai/mcp-server": {
      "@modelcontextprotocol/sdk": "^1.32.3",
      "zod": "4.6.7"
    }
  }
}
```

After adding overrides to an existing Pi npm root, reinstall `pi-zai-mcp` there and verify with `npm ls @z_ai/mcp-server @modelcontextprotocol/sdk zod && npm audit --omit=dev`.

The extension uses the [MCP v2 client](https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2) with the default `initialize` handshake. The v1 SDK remains a development dependency for the vendor-compatible test server and wire schemas. Keep `cross-spawn` on the supported 7.x line while MCP and Pi import its default export, removed in v8.

## Strict Oxlint and Oxfmt

Adopted [Agentic Engineering Baseline v1.0](https://fitchhub.com/standards/agent-baseline/v1.0.md) and [Strict Oxlint and Oxfmt v6.0](https://fitchhub.com/standards/oxlint-oxfmt/v6.0.md). This package owns the Pi entrypoints in `extensions/`, the runtime and vision preload in `src/`, `scripts/`, `test/`, root tool configuration and `.github/workflows/`. Targets are official Pi and Fitch Pi on Apple Silicon macOS, Linux and Android/Termux. Windows is best effort without CI.

The root [NodeNext project](../tsconfig.json) checks the TypeScript sources and JavaScript with Node 24 declarations, the oldest supported major. [Oxlint](../oxlint.config.ts) keeps the Node plugin, readonly parameter checks, strict void returns, rejection checks, unknown string conversion and control-regex checks beyond the base profile. Test limits include helpers and fixtures. Await `node:test` registrations and nested tests; there are no safe-call exemptions. Only `*.test-d` and `*.spec-d` type tests may use a described `@ts-expect-error`.

[Adoption revision](https://github.com/fitchmultz/pi-zai-mcp/commit/bad2366a077179d5b407d16a3f54a41cad6f8f30): `npm ci --ignore-scripts` installed Oxlint 1.98.0, tsrs 7.1.0-rc.5, Oxfmt 0.83.0 and TypeScript 7.1.2 with npm 12.2.3. `npm run lint`, `format:check`, `typecheck` and `test:quality` passed. The [scope test](../test/quality-language.test.mjs) compared Git paths with `oxlint --debug=files .` and `tsc --listFilesOnly` and inspected `tsc --showConfig`: all 17 production files (15 TS, 2 JS) and 8 test-only JS files matched. Temporary unawaited imports from `src/output.ts` failed type-aware lint in an extension, a JS script and a test helper. The HTTP expiry, vision cancellation/timeout and shutdown tests passed against the new client.

That revision ships sources directly: no build, generation, starter templates, handwritten declarations or bulk suppressions. Oxfmt owns supported files except npm's lockfile. `skipLibCheck` isolates upstream declarations (including Pi AI's JSON imports without NodeNext attributes, TS1543). Check any future handwritten declarations in full. The [compatibility workflow](../.github/workflows/pi-compatibility.yml) requires the static lane and both hosts' runtime checks; release qualification verifies the packed consumer.

### Code quality exceptions

The [comment checker](../scripts/check-lint-directives.mjs) requires a specific `-- QX-ID: reason` on a named next-line exception. The repository scan rejects stale, duplicated or moved approvals; Oxlint independently rejects unused directives. Review all three exceptions by 2027-03-26 or sooner if the SDK, lint options or ownership changes.

| ID       | Scope & rationale                                                                                                                                                                                                                                                                                                                                                          |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QX-001` | `unicorn/prefer-add-event-listener` only on the two `Client.onclose` assignments in `src/connections.ts`: MCP client 2.6.0 exposes a callback, not `EventTarget`. The first observes actual child exit; the second chains it before invalidating the connection. Native vision and HTTP tests cover both paths.                                                            |
| `QX-002` | `no-await-in-loop` off in `src/auth.ts` and `test/native-http.test.mjs`: auth stops at the first resolved key without invoking later provider commands, and native HTTP credential/error scenarios mutate `process.env` in deterministic order.                                                                                                                            |
| `QX-003` | `no-param-reassign` permits property updates to `owner` only in `src/index.ts` and `src/connections.ts`. Queue, shutdown and error handling share one `ManagedServer` identity; replacing it would leave existing callers with stale state. The native option matches by name, so reserve `owner` for this state. Other parameters and direct reassignment remain checked. |

Remove `QX-001` when the SDK provides an event listener or equivalent close subscription. Remove `QX-002` per file when ordered credential resolution or shared environment changes no longer require sequential awaits. Remove `QX-003` per file when it no longer mutates the shared server owner through a parameter.

## Automatic npm releases

Follows the [shared npm release workflow](https://github.com/fitchmultz/.github/blob/main/docs/npm-releases.md) when installable package files change, gated by compatibility qualification, `npm run ci`, and retained consumer-audit reporting (`.github/workflows/release-consumer-audit.yml`).
