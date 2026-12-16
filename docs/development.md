# Development and maintenance

[Back to the README](../README.md)

## Local setup

```bash
git clone https://github.com/fitchmultz/pi-zai-mcp.git
cd pi-zai-mcp
npm install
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

- **Release-age cooldown (`.npmrc`):** `min-release-age=2` (exempting `@earendil-works/*` and `@fitchmultz/*` by name only) requires `npm@12.2.0` (`>=11.17`). `npm ci` honors exact locked versions regardless of age; for urgent third-party security fixes within the 2-day window, pass `--min-release-age=0` on that install command rather than widening `min-release-age-exclude`.
- **Downstream consumer overrides:** `@z_ai/mcp-server@0.1.6` pins `@modelcontextprotocol/sdk@1.26.0` and Zod 3 (affected by [GHSA-6qxp-vccf-f47h](https://github.com/advisories/GHSA-6qxp-vccf-f47h) and [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5); note `@z_ai/mcp-server` uses stdio rather than the vulnerable OAuth client path). Root `overrides` in `package.json` patch git/root installs (`npm run ci` requires 0 root vulnerabilities), but npm consumers installing `pi-zai-mcp` as a dependency must place scoped overrides in their own root manifest (`.pi/npm/package.json` or `~/.pi/agent/npm/package.json`) until upstream updates:

```json
{
  "overrides": {
    "@z_ai/mcp-server": {
      "@modelcontextprotocol/sdk": "^1.32.2",
      "zod": "4.6.7"
    }
  }
}
```

After adding overrides to an existing Pi npm root, reinstall `pi-zai-mcp` there and verify with `npm ls @z_ai/mcp-server @modelcontextprotocol/sdk zod && npm audit --omit=dev`.

## Code quality exceptions

`oxlint.config.ts`, `scripts/check-lint-directives.mjs`, `test/quality-config.test.mjs`, and `test/quality-language.test.mjs` enforce strict type-aware linting, checked JS/TS scope, and single-site `-- QX-ID: <reason>` directives:

| ID       | Scope & rationale                                                                                                                                                                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QX-001` | `unicorn/prefer-add-event-listener` on `Client.onclose` in `src/connections.ts`: MCP SDK exposes a callback property rather than `EventTarget`.                                                                                                 |
| `QX-002` | `no-await-in-loop` off in `src/auth.ts` and `test/native-http.test.mjs`: auth stops at the first resolved key without invoking later provider commands, and native HTTP credential/error scenarios mutate `process.env` in deterministic order. |
| `QX-003` | `no-param-reassign` allowing `owner` property updates in `src/index.ts`/`src/connections.ts`: only the explicit `ManagedServer` lifecycle owner mutates transport and queue state.                                                              |

## Automatic npm releases

Follows the [shared npm release workflow](https://github.com/fitchmultz/.github/blob/main/docs/npm-releases.md) when installable package files change, gated by compatibility qualification, `npm run ci`, and retained consumer-audit reporting (`.github/workflows/release-consumer-audit.yml`).
