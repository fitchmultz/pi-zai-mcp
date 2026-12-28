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

Tested against [supported Pi hosts](reference.md) (official Pi and `fitchmultz/pi`) on Node.js 26.13.1+, which is supported and qualified in CI. Node.js 24.22.3 or later in the 24.x series (`>=24.22.3 <25`) is best-effort only with no support guarantee and is not qualified in CI. Host packages stay optional `*` peers so package managers do not hard-pin Pi.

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

Adopted [Agentic Engineering Baseline v1.5](https://fitchhub.com/standards/agent-baseline/v1.5.md) and [Strict Oxlint and Oxfmt v6.2](https://fitchhub.com/standards/oxlint-oxfmt/v6.2.md). This package owns the Pi entrypoints in `extensions/`, the runtime and vision preload in `src/`, `scripts/`, `test/`, root tool configuration, and `.github/workflows/`. Targets are official Pi and Fitch Pi on Apple Silicon macOS, Linux, and Android/Termux. Windows is best effort without CI.

The root [NodeNext project](../tsconfig.json) checks the TypeScript sources and JavaScript against the pinned `@types/node` declarations. [Oxlint](../oxlint.config.ts) keeps the Node plugin, readonly parameter checks, strict void returns, rejection checks, unknown string conversion, and control-regex checks beyond the v6.2 Appendix A base profile (`no-param-reassign: { props: false }`, `import/no-cycle: { ignoreTypes: true }`, `unicorn/require-post-message-target-origin: "off"`, and structural caps `15/4/7/1000` in production and `20/5/8` with `max-lines: "off"` and `no-empty-function: "off"` in runtime and type tests). Test limits include helpers and fixtures. Await `node:test` registrations and nested tests; there are no safe-call exemptions. Only `*.test-d` and `*.spec-d` type tests may use a described `@ts-expect-error`.

Verified on the v1.5 and v6.2 upgrade (2026-12-27): `npm ci --ignore-scripts` resolved Oxlint 1.99.0, tsrs 7.1.0, Oxfmt 0.84.0, and TypeScript 7.1.2 with npm 12.2.3. `npm run check:static` (`lint`, `format:check`, `test:quality`, `test:unit`, `pack:check`) and `npm run typecheck` passed. The [scope test](../test/quality-language.test.mjs) compared Git paths with `oxlint --debug=files .` and `tsc --listFilesOnly` and inspected `tsc --showConfig`: all 26 maintained JS/TS files matched (18 production files: 15 TS and 3 JS; 8 test-only JS files).

This package ships sources directly: no build, generation, starter templates, handwritten declarations, or bulk suppressions. [Oxfmt](../.oxfmtrc.json) owns supported files (including `package.json` key sorting via `sortPackageJson: true`) except npm's lockfile. `skipLibCheck` isolates upstream declarations (including Pi AI's JSON imports without NodeNext attributes, TS1543). Check any future handwritten declarations in full. The [compatibility workflow](../.github/workflows/pi-compatibility.yml) requires the `quality` job (production lockfile audit plus checksum-verified `shellcheck` and `actionlint` workflow checks), the static lane, and both hosts' runtime checks; release qualification verifies the packed consumer.

Third-party GitHub Actions in `.github/workflows/` are pinned to full commit SHAs. First-party reusable workflows in `fitchmultz/.github/.github/workflows/*.yml@main` stay at `@main` because they resolve `job.workflow_sha` internally to bind the shared automation revision. Workflow verification runs in `.github/workflows/pi-compatibility.yml` (rather than shared `baseline.yml`, which enforces zero inline lint directives and omits the `queue` ignore) and locally via `shellcheck_bin="$(command -v shellcheck)" && actionlint -shellcheck "$shellcheck_bin" -ignore 'unexpected key "queue" for "concurrency" section' .github/workflows/*.yml` so a missing `shellcheck` binary fails closed. The narrow `-ignore` tool-level exception covers `concurrency.queue: max` in `.github/workflows/npm-version.yml`, which GitHub Actions supports but actionlint 1.7.12 does not yet recognize.

### Code quality exceptions

The [comment checker](../scripts/check-lint-directives.mjs) requires a specific `-- QX-ID: reason` on a named next-line exception. The repository scan rejects stale, duplicated, or moved approvals; Oxlint independently rejects unused directives. Review both active exceptions (`QX-001` and `QX-002`) by 2027-03-26 or sooner if the SDK, lint options, or ownership changes. `QX-003` (`no-param-reassign` `owner` override in `src/index.ts` and `src/connections.ts`) was retired in the v6.2 upgrade once `no-param-reassign` moved to `{ props: false }`.

| ID       | Scope & rationale                                                                                                                                                                                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QX-001` | `unicorn/prefer-add-event-listener` only on the two `Client.onclose` assignments in `src/connections.ts`: MCP client 2.6.0 exposes a callback, not `EventTarget`. The first observes actual child exit; the second chains it before invalidating the connection. Native vision and HTTP tests cover both paths. |
| `QX-002` | `no-await-in-loop` off in `src/auth.ts` and `test/native-http.test.mjs`: auth stops at the first resolved key without invoking later provider commands, and native HTTP credential/error scenarios mutate `process.env` in deterministic order.                                                                 |

Remove `QX-001` when the SDK provides an event listener or equivalent close subscription. Remove `QX-002` per file when ordered credential resolution or shared environment changes no longer require sequential awaits.

## Automatic npm releases

Follows the [shared npm release workflow](https://github.com/fitchmultz/.github/blob/main/docs/npm-releases.md) when installable package files change, gated by compatibility qualification, `npm run ci`, and retained consumer-audit reporting (`.github/workflows/release-consumer-audit.yml`).
