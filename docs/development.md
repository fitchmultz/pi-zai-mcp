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

The repository `.npmrc` sets `ignore-scripts=true` so dependency installs do not execute untrusted package lifecycle scripts by default.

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
npm run check:size       # file byte and line limits against .fitchhub/standards-record.json
npm run check:waivers    # standards record validation + removalCommand probes
npm run check:workflows  # GitHub Actions SHA pin, digest, and concurrency invariants (YAML AST)
npm run pack:check       # packed-tarball allowlist, shipped-import audit, byte parity, and clean consumer typecheck
npm run check:static     # size, waivers, workflows, lint/directive policy, format:check, quality/unit tests, pack:check
npm run check:runtime    # typecheck + native HTTP and offline vision runtime suites
npm run check            # check:static + check:runtime (aliased by check:compat)
npm run ci               # check + production npm audit --omit=dev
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

This repository follows the [Agentic Engineering Baseline](https://fitchhub.com/standards/agent-baseline.md) and [Strict Oxlint and Oxfmt](https://fitchhub.com/standards/oxlint-oxfmt.md). The machine-readable repository record at [`.fitchhub/standards-record.json`](../.fitchhub/standards-record.json) is the single source of truth for pinned standard versions (`agent-baseline` v1.8 and `oxlint-oxfmt` v6.4) and active standing waivers (including expiry dates and executable removal probes verified by `npm run check:waivers`).

- **Scope and type/lint enforcement:** `tsconfig.json` (NodeNext, `checkJs: true`), `oxlint.config.ts` (type-aware, `--deny-warnings`), and `.oxfmtrc.json` cover all repository JavaScript and TypeScript under `extensions/`, `src/`, `scripts/`, `tools/`, `test/`, and `oxlint.config.ts` (enforced by `test/quality-language.test.mjs`). The package ships sources directly with zero handwritten `.d.ts` files. `scripts/check-lint-directives.mjs` scans the Git source inventory, restricts inline lint suppressions to standalone single-rule `// oxlint-disable-next-line <rule> -- <specific reason>` comments (with unused directives rejected by Oxlint), and limits compiler suppressions to described `@ts-expect-error` assertions in dedicated `*.test-d` or `*.spec-d` files.
- **Packed consumer verification:** `scripts/check-packed-consumer.mjs` packs the tarball with `--ignore-scripts`, enforces a strict file allowlist (`package.json`, `README.md`, `LICENSE`, `CHANGELOG.md`, `extensions/**`, and `src/**` with zero `.d.*ts` files, `node_modules/`, or dotfile segments), unpacks into a clean temporary consumer directory, confirms extension entrypoint bytes match repository sources, audits every shipped source file with `oxc-parser` so non-relative imports resolve only to `node:*`, `dependencies`, or `peerDependencies`, and typechecks the unpacked package against installed host peer types.
- **Workflow and shell checks:** `.github/workflows/pi-compatibility.yml`'s `quality` job runs the production lockfile audit, `shellcheck -- tools/check-size.sh`, `tools/check-size.sh`, `tools/check-waivers.mjs --probe`, and `actionlint` with checksum-verified binaries; `scripts/check-workflow-pins.mjs` (`npm run check:workflows`, backed by the `yaml` parser) runs in the `static` job via `npm run check:static` right after `npm ci --ignore-scripts`. `actionlint` runs strictly across workflows except for the narrow `concurrency.queue` ignore scoped exclusively to `.github/workflows/npm-version.yml`:

```bash
shellcheck_bin="$(command -v shellcheck)"
actionlint -shellcheck "$shellcheck_bin" \
  .github/workflows/npm-release.yml \
  .github/workflows/pi-compatibility.yml \
  .github/workflows/release-consumer-audit.yml
actionlint -shellcheck "$shellcheck_bin" \
  -ignore 'unexpected key "queue" for "concurrency" section' \
  .github/workflows/npm-version.yml
```

## Automatic npm releases

Follows the [shared npm release workflow](https://github.com/fitchmultz/.github/blob/main/docs/npm-releases.md) when installable package files change, gated by compatibility qualification, `npm run ci`, and retained consumer-audit reporting (`.github/workflows/release-consumer-audit.yml`).
