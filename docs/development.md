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

## Running tests

`npm test` runs the suite in parallel, with a separate Node process per file. CI runs `test:quality` and `test:unit` once and `test:runtime` against each Pi host.

To split a run across workers, use the same file pattern on each worker and put `--test-shard` before the pattern:

```bash
node --test --test-shard=1/2 "test/*.test.mjs"
node --test --test-shard=2/2 "test/*.test.mjs"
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

The [official vision server](https://docs.z.ai/devpack/mcp/vision-mcp-server) `@z_ai/mcp-server@0.1.6` requires `@modelcontextprotocol/sdk@1.26.0` and Zod 3. A fresh npm install also pulls in `@hono/node-server@1.19.20`. These versions have [eight reviewed advisories](../.github/workflows/release-consumer-audit.yml). The child exposes only stdio tools with string and enum inputs. It does not serve HTTP, use OAuth, enable experimental tasks, or validate constrained collections. This does not fix the dependencies for other consumers.

The repository's production lockfile audit must be clean. [npm applies overrides only from the root manifest](https://docs.npmjs.com/cli/v12/configuring-npm/package-json/#overrides). When installing `pi-zai-mcp` as a dependency, add these overrides to the consuming root (`.pi/npm/package.json` or `~/.pi/agent/npm/package.json`):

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

After adding overrides to an existing Pi npm root, reinstall `pi-zai-mcp` there and verify with `npm ls @z_ai/mcp-server @modelcontextprotocol/sdk @hono/node-server zod && npm audit --omit=dev`. On a vendor or transport change, repeat the fresh and overridden installs and check that both vision children list all eight tools. The release audit retains the unmodified consumer lock and report. Any changed finding requires review, including a partial fix. Remove the exception and the overrides when the unmodified install is clean.

The extension uses the [MCP v2 client](https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2) with the default `initialize` handshake. The v1 SDK remains a development dependency for the vendor-compatible test server and wire schemas. Keep `cross-spawn` on the supported 7.x line while MCP and Pi import its default export, removed in v8.

## Strict Oxlint and Oxfmt

This repository follows the [Agentic Engineering Baseline](https://fitchhub.com/standards/agent-baseline.md) and [Strict Oxlint and Oxfmt](https://fitchhub.com/standards/oxlint-oxfmt.md). See [`.fitchhub/standards-record.json`](../.fitchhub/standards-record.json) for pinned versions and standing waivers. `npm run check:waivers` validates the record, including scopes, expiry dates, and any removal probes.

- **Scope and type/lint enforcement:** `tsconfig.json` (NodeNext, `checkJs: true`), `oxlint.config.ts` (type-aware, `--deny-warnings`), and `.oxfmtrc.json` cover all repository JavaScript and TypeScript under `extensions/`, `src/`, `scripts/`, `tools/`, `test/`, and `oxlint.config.ts` (enforced by `test/quality-language.test.mjs`). The package ships sources directly with zero handwritten `.d.ts` files. `scripts/check-lint-directives.mjs` scans the Git source inventory, restricts inline lint suppressions to standalone single-rule `// oxlint-disable-next-line <rule> -- <specific reason>` comments (with unused directives rejected by Oxlint), and limits compiler suppressions to described `@ts-expect-error` assertions in dedicated `*.test-d` or `*.spec-d` files.
- **Packed consumer verification:** `scripts/check-packed-consumer.mjs` checks the tarball allowlist and installs it with the declared Pi peers and Node types in a clean npm project with lifecycle scripts disabled. It checks entrypoint bytes, audits imports, typechecks every installed JS/TS source, and loads the installed package with Pi's resource loader offline to verify all four tools and `/zai-mcp-status` register.
- **Node host declarations:** This is a source-only extension with no library exports or maintained declarations. Both `tsconfig.json` and the generated packed consumer inherit `skipLibCheck: true` while all owned sources use strict checking and `exactOptionalPropertyTypes`. With Node 26 types, official Pi 1.12.0's `dist/core/tools/find.d.ts` refers to `path.PlatformPath` (TS2694), `@google/genai/dist/node/node.d.ts` needs `RequestInfo` (TS2552) and `HeadersInit` (TS2304), and `@modelcontextprotocol/sdk/dist/esm/shared/transport.d.ts` needs `HeadersInit` (TS2304). DOM globals do not describe this host. On SDK or host changes, set `skipLibCheck` to `false` in `tsconfig.json` and run `npm run typecheck` and `npm run pack:check` independently. Remove the accommodation for each program that passes. The inventory test rejects skipped maintained declarations, and the pack check rejects shipped declarations.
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

The [shared npm release workflow](https://github.com/fitchmultz/.github/blob/main/docs/npm-releases.md) versions and publishes changes to the installed package. Update the `fitchmultz/.github` calls in `pi-compatibility.yml`, `npm-version.yml`, and `npm-release.yml` together to the same reviewed commit. Release jobs pass the plan's exact automation revision to qualification and the fresh consumer audit, so retained evidence and publication use the same code. Relative workflow calls use the caller's commit.
