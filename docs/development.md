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

## Host compatibility

Pi **1.7.0** or later and Node.js **24.22.3** (24.x) or **26.13.1** and newer are required. Host runtime packages remain optional wildcard peers rather than hard peer/engines pins, so package managers do not enforce the Pi floor. Required qualification targets are the latest stable official Pi and latest maintained fork `main`, resolving version/commit once per workflow run and retaining exact SDK/CLI evidence. Locked development dependencies are reproducible snapshots, not validation targets.

## Verify this repo

Dated host qualification and live-service results are recorded in [Pi 1.0 qualification](../PI_1_0_QUALIFICATION.md); they do not certify a new host or guarantee future service availability. For current qualification, use the shared qualifier with `--host official --target latest` and separately with the packed latest fork revision, selecting each consistent host graph before `npm run check:compat`. Plain `npm ci --ignore-scripts` installs only the locked development snapshot. The contract runs types, existing argument/transport smokes, native loading of all five resources, missing-auth rejection, loopback MCP search and private large-output checks, connected-session termination on reload, shutdown cleanup, and dry-run packing. It also starts the real bundled vision child with intercepted fetch and denied network to verify credential/platform scoping, high-volume stderr disposal, all vision source paths against session cwd, placeholder rejection and physical child exit before the next queued call after cancellation/timeout. Loopback HTTP checks cover expired-session recovery without replay, truthful status and private bounded MCP/SDK failures; small original errors retain identity. Use an empty HOME/agent profile. The compatibility gate deliberately excludes `npm audit` and never connects to Z.ai; audit and live service checks remain separate. This does not certify Z.ai availability or every advertised Node/platform target.

```bash
npm install
npm run lint
npm run ci
npm run check:compat
npm publish --dry-run
```

For install-path checks, use a temporary project so local `.pi/settings.json` changes do not affect another repo:

```bash
tmpdir="$(mktemp -d)"
cd "$tmpdir"
pi install -l /path/to/pi-zai-mcp
```

### Dependency security

**Release-age cooldown (`.npmrc`):** `.npmrc` sets `min-release-age=2` (requiring npm 11.17+ / the repo's pinned `npm@12.2.0`) and exempts `@earendil-works/*` and `@fitchmultz/*`. Exemptions are named-only: transitive dependencies of exempt packages still follow the 2-day window. `npm ci` installs exact locked versions regardless of age. Fresh `npm install` calls for third-party versions younger than 2 days fail with `ETARGET ... with a date before ...` (or resolve an older version for a range). Wait out the window by default; when an urgent security fix must land earlier, pass `--min-release-age=0` for that install command instead of broadening `min-release-age-exclude`.

Audit both the repository's production graph and a fresh npm consumer of
`npm pack`. The direct SDK floor and scoped vision-server override install SDK
1.32.1 throughout this repository's locked production graph, and the lockfile
also updates `proxy-addr` to 2.0.8. `npm run ci` retains its strict production
audit; the release workflow runs this repository gate before publishing.

**Known upstream residual:** `@z_ai/mcp-server@0.1.5` pins MCP
SDK 1.26.0, affected by multiple advisories including
[GHSA-6qxp-vccf-f47h](https://github.com/advisories/GHSA-6qxp-vccf-f47h).
npm applies overrides only at an installation root. This repo's lockfile and
overrides protect root installs, including Pi's checked-out Git package, but
not npm consumers installing this package as a dependency. Those consumers
still receive the vendor's pinned SDK; npm reports its advisories propagated
through the vendor and `pi-zai-mcp`, and separately reports a vulnerable nested
`@hono/node-server`. A clean repository audit does not mean a clean downstream
graph.

The vendor also requires Zod 3, which is affected by
[GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
There is no patched Zod 3 release. The repository's scoped override selects
patched Zod 4 for the vision server at the installation root. The eight curated
vision actions and invalid-input handling have been checked against that graph.
Fresh npm consumers without their own override still receive the vendor's
Zod 3 and report its advisory. The vendor's tool input schemas use fixed string
and enum fields rather than the constrained collections in that advisory; this
observation does not certify the nested SDK or other consumers. The newer
vendor release still requires Zod 3 and SDK 1.26.0.

Until the vendor updates its SDK and Zod dependencies, npm consumers can add
these scoped overrides to their own root manifest and then regenerate their
lockfile. For a Pi-managed project package, that manifest is
`.pi/npm/package.json`; for a global package, it is `npm/package.json` under
the Pi agent directory:

```json
{
  "overrides": {
    "@z_ai/mcp-server": {
      "@modelcontextprotocol/sdk": "^1.32.1",
      "zod": "4.6.7"
    }
  }
}
```

An existing npm lockfile can retain the old nested SDK after adding overrides.
For a Pi-managed npm package, reinstall its existing source from the npm root
without changing Pi's per-resource settings, then verify the resolved graph:

```bash
spec="$(node -p 'require("./package.json").dependencies["pi-zai-mcp"]')"
npm uninstall pi-zai-mcp && npm install "pi-zai-mcp@$spec"
npm ls @z_ai/mcp-server @modelcontextprotocol/sdk zod
npm audit --omit=dev
```

Remove the scoped overrides when the vendor releases patched dependencies.

The affected OAuth client path is not used here. The vendor's `build/index.js`
runs `McpServer` with `StdioServerTransport`; the advisory explicitly excludes
MCP servers and stdio clients. The extension's HTTP client uses the patched
direct SDK with static Bearer headers, not an OAuth `authProvider`, `withOAuth()`
or `auth()`/`fetchToken()`. This reachability assessment covers the extension's
current transports, not other applications using the SDK. Upgrade the vendor
when it releases a patched SDK dependency.

## Code quality

### Adoption record

- **Repository and standard:** `fitchmultz/pi-zai-mcp` targets [Strict Oxlint and Oxfmt v5.8](https://fitchhub.com/standards/oxlint-oxfmt/v5.8.md). See the [upgrade pull request](https://github.com/fitchmultz/pi-zai-mcp/pull/82) for the verified revision, commands, and hosted checks.
- **Runtime and tools:** Node.js 24.22.3 or later in the 24.x line, or Node.js 26.13.1 and later. npm 12.2.0 is the CI package manager. The locked tools are Oxlint 1.96.0, tsrs 7.1.0-beta.tsrs8, Oxfmt 0.81.0, and TypeScript 7.0.2.
- **Lint and compiler:** `oxlint.config.ts` loads automatically and uses tsrs for type-aware lint (`typeAware: true`, `typeCheck: false`). The independent `npm run typecheck` gate runs `tsc --noEmit` and reports compiler diagnostics. Its `tsconfig.json` covers all maintained JS and TS, including tests, scripts, and the lint config. The scope regression compares the Git inventory against Oxlint's file list and TypeScript's actual program.
- **Source profiles:** Production uses modified complexity 10, depth 3, five parameters, and 800 effective lines per file, excluding blank lines and comments. Tests, the smoke script, and the offline vision fixture use complexity 15, depth 4, and six parameters, with no file length limit. Declaration files have no structural limits. Only dedicated `*.test-d.{ts,mts,cts}` files may use a described `@ts-expect-error` of at least ten characters. The repository has no handwritten declarations today.
- **Formatting and output:** Oxfmt formats supported files via `.oxfmtrc.json`. It retains the existing style and package manifest order, uses Git's ignores, and leaves npm's lockfile to npm. Pi loads the package's TypeScript source directly. There is no generated source or compiled bundle. `npm run build` checks the publishable files with `npm pack --dry-run`.
- **Acceptance:** Run `npm run check` for lint, formatting, directive and coverage tests, TypeScript, smoke, native runtime tests, and the package check. `npm run ci` adds the production audit and runs in the compatibility workflow. The shared qualifier runs `npm run check:compat` against both selected Pi hosts and exercises the packed artifact.

**Compiler compatibility:** See `QX-004` below — `exactOptionalPropertyTypes` is recorded as a Section 4.2 third-party declaration exception while the lock stays on `@modelcontextprotocol/sdk@1.32.1`.

### Stricter local checks

| Check                                                                                | What it protects                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node` plugin with the blocking categories                                           | Node-specific checks on filesystem, process, and module APIs.                                                                                                                                                                                             |
| `typescript/prefer-readonly-parameter-types`                                         | Explicit borrowed inputs remain readonly. Inferred callback parameters stay contextual; allowances are limited to named declarations from TypeScript, Node, Undici, Pi, and MCP, plus the local `ManagedServer` owner. Generic containers are not exempt. |
| `typescript/no-unnecessary-condition` with `checkTypePredicates: true` in production | Detects redundant predicate calls outside tests. Tests use the baseline predicate setting so runtime assertions can check invariants the compiler already knows.                                                                                          |
| `typescript/no-base-to-string` with `checkUnknown: true`                             | Requires narrowing unknown values before string conversion, preventing opaque diagnostic text.                                                                                                                                                            |
| `typescript/strict-void-return` with `allowReturnAny: false`                         | Catches accidentally discarded callback results, including results typed as `any`.                                                                                                                                                                        |
| `typescript/prefer-promise-reject-errors` with `allowThrowingUnknown: false`         | Rejects unverified error values at `Promise.reject`; ordinary rethrows still preserve identity.                                                                                                                                                           |
| `no-await-in-loop` and `no-control-regex`                                            | Catch accidental serial waits and accidental control characters in patterns. Ordered auth and runtime tests have explicit exceptions.                                                                                                                     |
| Repo-owned directive and language-scope checks                                       | Prevent hidden lint or compiler suppressions and prevent maintained files from silently leaving the lint or checked-JavaScript/TypeScript project.                                                                                                        |

Tests use `node:test` and await registrations and subtests. The floating-promise check has no safe-call exemptions. Vitest is not used.

### Quality exceptions

| Record                                               | Scope and reason                                                                                                                                                                                                                                                                                                                                            | Remaining protection and verification                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QX-001: MCP close callbacks                          | `unicorn/prefer-add-event-listener` flags both `Client.onclose` assignments in `src/connections.ts`. The SDK exposes a callback property rather than an `EventTarget`; using an event adapter would hide callback identity and sequencing.                                                                                                                  | Two next-line directives cover only the assignments. Scoped lint and the directive-policy tests check the scope; the native suite covers disconnect, child exit, and reload. Revisit if the SDK adds an event API.                                                        |
| QX-002: Ordered authentication and runtime scenarios | `no-await-in-loop` is off in `src/auth.ts` and `test/native-runtime.test.mjs`. Auth stops at the first configured key and must not run later providers' commands. Runtime scenarios share environment and child disposal, so running them in parallel would change their inputs and teardown.                                                               | The rule stays active elsewhere. Smoke checks auth precedence and command caching; the native suite exercises the ordered scenarios. Revisit when either operation no longer shares ordered state.                                                                        |
| QX-003: Lifecycle and stream ownership               | `no-param-reassign` permits property writes only on `owner` in `src/index.ts` and `src/connections.ts` and `stream` in `scripts/smoke.mjs`. The live server owner advances and clears its own lifecycle state. Smoke must replace and restore the actual stream's `write` method. Cloning either value would change the object observed by the SDK or Node. | Other parameters remain protected. Readonly allowances name the local `ManagedServer` and Node `WriteStream` declarations. Smoke tests teardown races and stream output, and the native suite checks reload and shutdown. Revisit if ownership or output capture changes. |
| QX-004: MCP SDK 1.32.1 `exactOptionalPropertyTypes`  | `tsconfig.json` sets `"exactOptionalPropertyTypes": false` (Section 4.2 third-party declaration exception). The locked `@modelcontextprotocol/sdk@1.32.1` declares `Transport.sessionId?: string` while `StreamableHTTPClientTransport` exposes `sessionId: string                                                                                          | undefined`, causing `tsc --noEmit`to reject`client.connect(transport)`at`src/connections.ts:128` (`TS2379`).                                                                                                                                                              | All other Section 4.2 strict options (`strict`, `noUncheckedIndexedAccess`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noImplicitOverride`, `noUncheckedSideEffectImports`, `erasableSyntaxOnly`, `verbatimModuleSyntax`) remain enabled and enforced by `test/quality-language.test.mjs`. Revisit and enable `exactOptionalPropertyTypes: true` when `@modelcontextprotocol/sdk` is upgraded to `1.32.2` or newer. |

For an inline exception, name one rule in `oxlint-disable-next-line` and append `-- QX-ID: specific reason` on the same line. Record the exception here. The checker examines actual comments, rejects multiline disables and inline downgrades, and leaves unused-disable reporting to Oxlint. Tests exercise the repo's checker and source coverage, not the behavior of built-in rules.

```bash
npm run format
npm run lint:fix
npm run format
npm run check
npm run ci
```

## Automatic npm releases (maintainers)

After a reviewed change merges into `main`, the [shared release procedure](https://github.com/fitchmultz/.github/blob/main/docs/npm-releases.md) commits a GitHub-signed patch-version update directly onto `main` when the merge changes the package users install, then publishes matching npm and GitHub releases after compatibility checks and candidate-tarball qualification. A merge that changes only CI, tests or development tooling ships with the next release. The repository's strict production audit remains a blocking check. A fresh npm consumer also installs and audits the exact retained tarball; its full report and resolved lock are retained, and advisory findings are reported without presenting the known upstream residual as a clean audit. An audit that cannot complete fails the release gate. Enable publishing only after confirming this package is already published on the owner's npm account, as required by [AGENTS.md](../AGENTS.md). Existing releases are not overwritten.

Failed/unpublished candidates can retry daily at 12:17 UTC or via manual dispatch of `npm release` on `main`, without another bump. Set repository variable `NPM_RELEASE_ENABLED` to anything other than `true` to stop new release plans; cancel pending runs separately when needed. Workflow validation is not evidence of a completed real OIDC publication.

## Project map

```text
extensions/zai-mcp-*.ts  # per-server pi package entrypoints plus status command
extensions/zai-mcp.ts    # legacy all-in-one entrypoint for direct local loading
src/index.ts             # curated execution, bounded failures and package registration
src/connections.ts       # MCP connections, serial queues, cancellation and disposal
src/curated-tools.ts     # curated runtime schemas, metadata and call rendering
src/auth.ts              # native service-key precedence and ordered provider resolution
src/register-tool.ts     # typed native Pi tool adapter
src/tools.ts             # argument projection and bounded result rendering
src/output.ts            # private saved outputs and bounded MCP text
src/runtime-state.ts     # per-session state shared across split entrypoints loaded as separate modules
src/servers.ts           # canonical MCP server definitions and legacy env allowlist
oxlint.config.ts         # strict type-aware lint policy
package.json             # npm + pi package manifest
CHANGELOG.md             # release notes
```
