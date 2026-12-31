# Changelog

All notable changes to this project are documented here.

## Unreleased

## 0.2.42 - 2026-12-31

<!-- npm-release:unreleased:start -->

- Cancelling a call as a large result or error finishes writing now removes the undelivered file. Files from earlier completed calls stay available.
- If a Z.AI session fails to close, Pi reports which cleanup step failed without exposing credentials or replacing the original tool error.

<!-- npm-release:unreleased:end -->

- chore: adopt FitchHub standards v1.8 and Oxlint-Oxfmt v6.4 (#112) ([1044787](https://github.com/fitchmultz/pi-zai-mcp/commit/10447875230906e854dba72d1336691928240d73))

### What's Changed

- chore: adopt FitchHub standards v1.8 and Oxlint-Oxfmt v6.4 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/112
- chore(deps-dev): bump typebox to 1.4.13 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/113
- chore: resolve standards audit follow-up findings by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/114
- Clean up cancelled Z.AI calls and verify releases against one reviewed workflow revision by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/116

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.41...v0.2.42

## 0.2.41 - 2026-12-28

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- ci: batch npm version checks weekly (PIF-450) (#107) ([01e397c](https://github.com/fitchmultz/pi-zai-mcp/commit/01e397c4926ad34d90cefe7e69fccb75abc789ef))

### What's Changed

- ci: batch npm version checks weekly (PIF-450) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/107
- fix: harden MCP connection lifetimes, session isolation, and baseline config (PIF-454) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/108
- perf: lazy-load MCP clients and release call lock before formatting by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/109
- chore: migrate to FitchHub standards v1.5 / v6.2 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/110
- chore(ci): move Node 24 workflows to Node 26 and document best-effort Node 24 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/111

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.40...v0.2.41

## 0.2.40 - 2026-12-25

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Sync Pi development dependencies to 1.11.0 (PIF-421) (#103) ([a68d9e8](https://github.com/fitchmultz/pi-zai-mcp/commit/a68d9e8ea703906ac3b38213a5d602ad4149e450))

### What's Changed

- Sync Pi development dependencies to 1.11.0 (PIF-421) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/103
- docs(glm-setup): update text coding example to zai/glm-5.4 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/104
- docs: align GLM setup guide with Pi 1.11.0 zai catalog by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/105
- chore: bump Pi development dependencies to 1.12.0 (PIF-447) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/106

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.39...v0.2.40

## 0.2.39 - 2026-12-21

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- fix(vision): preserve literal @-prefixed file paths (#102) ([5510822](https://github.com/fitchmultz/pi-zai-mcp/commit/5510822515a2b6bb1008bb21985e3163e46372c4))

### What's Changed

- fix(vision): preserve literal @-prefixed file paths by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/102

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.38...v0.2.39

## 0.2.38 - 2026-12-17

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Use import.meta.main for the lint checker and refresh workflow action pins (#100) ([5dc5486](https://github.com/fitchmultz/pi-zai-mcp/commit/5dc5486749e9e83e7dddfd99a4c8c97ca072281c))

### What's Changed

- Use import.meta.main for the lint checker and refresh workflow action pins by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/100
- Adopt strict Oxlint and Oxfmt v6 and upgrade the MCP client by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/101

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.37...v0.2.38

## 0.2.37 - 2026-12-16

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- refactor: retire pre-0.2.35 shims, split CI lanes with release coverage reuse, and speed up tests (#99) ([becf0ee](https://github.com/fitchmultz/pi-zai-mcp/commit/becf0eee46de2d774903265aedce117d64e4cfbe))

### What's Changed

- refactor: retire pre-0.2.35 shims, split CI lanes with release coverage reuse, and speed up tests by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/99

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.36...v0.2.37

## 0.2.36 - 2026-12-15

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- docs: clarify Z.AI README and expand AGENTS.md module map (#98) ([3e13dd5](https://github.com/fitchmultz/pi-zai-mcp/commit/3e13dd5fffbab5af72705badb4c480fec301be90))

### What's Changed

- docs: clarify Z.AI README and expand AGENTS.md module map by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/98

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.35...v0.2.36

## 0.2.35 - 2026-12-12

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore: sync Pi development dependencies to 1.10.0 (PEA-246) (#96) ([f38f4ad](https://github.com/fitchmultz/pi-zai-mcp/commit/f38f4ad4f06c50322c6b8fc35bd29fbbe7ce43f6))

### What's Changed

- chore: sync Pi development dependencies to 1.10.0 (PEA-246) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/96
- Avoid spilling mirrored MCP results to disk by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/97

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.34...v0.2.35

## 0.2.34 - 2026-12-11

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore: upgrade dev dependencies to latest and unexport internal ServiceAuth type (#95) ([9658fe6](https://github.com/fitchmultz/pi-zai-mcp/commit/9658fe68772d2100a81a7b67f00f4a4e4c6b9a10))

### What's Changed

- chore: upgrade dev dependencies to latest by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/95

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.33...v0.2.34

## 0.2.33 - 2026-12-11

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore: upgrade Pi devDependencies to 1.9.1 (PEA-244) (#93) ([5e04cd9](https://github.com/fitchmultz/pi-zai-mcp/commit/5e04cd9ac2e9aa22421c8c9a9dcb0795c6585280))

### What's Changed

- chore: upgrade Pi devDependencies to 1.9.1 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/93
- fix: normalize and redact Z.AI credentials, preserve Windows single-line previews, and enforce 0600 spill permissions by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/94

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.32...v0.2.33

## 0.2.32 - 2026-12-10

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Normalize Z.AI HTTP bearer auth and update vision server (#92) ([a619195](https://github.com/fitchmultz/pi-zai-mcp/commit/a619195c175635067c78d99949297d7bb0c8d421))

### What's Changed

- Normalize Z.AI HTTP bearer auth and update vision server by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/92

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.31...v0.2.32

## 0.2.31 - 2026-12-10

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Correct POSIX output spill permissions in README (#90) ([455f81f](https://github.com/fitchmultz/pi-zai-mcp/commit/455f81f1534614ff4bae26d7bd39ab87a1daf5bb))

### What's Changed

- Correct POSIX output spill permissions in README by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/90

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.30...v0.2.31

## 0.2.30 - 2026-12-10

<!-- npm-release:unreleased:start -->

- npm no longer blocks installation on unlisted operating systems.

<!-- npm-release:unreleased:end -->

- Simplify Windows spill storage and remove the npm OS allowlist (#89) ([df16b63](https://github.com/fitchmultz/pi-zai-mcp/commit/df16b63edb13e765ab649ebf3f65615e04d6e490))

### What's Changed

- Simplify Windows spill storage and remove the npm OS allowlist by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/89

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.29...v0.2.30

## 0.2.29 - 2026-12-10

<!-- npm-release:unreleased:start -->

- Install on Windows with best-effort support.

<!-- npm-release:unreleased:end -->

- Allow installation on Windows (#88) ([83052fa](https://github.com/fitchmultz/pi-zai-mcp/commit/83052faab788b01c3ac6f8b4af686daf5d596a1e))

### What's Changed

- Allow installation on Windows by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/88

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.28...v0.2.29

## 0.2.28 - 2026-12-09

<!-- npm-release:unreleased:start -->

- Manage individual Z.AI tools with `pi config`. The old all-in-one entrypoint and `Z_AI_MCP_SERVERS` setting are removed (PEA-243).
- Z.AI tools reject unknown arguments, and compact results show the configured expand shortcut (PEA-243).

<!-- npm-release:unreleased:end -->

- Reject unknown Z.AI tool arguments and retire combined entrypoint (PEA-243) (#87) ([174348e](https://github.com/fitchmultz/pi-zai-mcp/commit/174348edc5f8da96215faf42b069d9d46acb4c41))

### What's Changed

- Reject unknown Z.AI tool arguments and retire combined entrypoint (PEA-243) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/87

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.27...v0.2.28

## 0.2.27 - 2026-12-07

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore(deps): override transitive minimatch to 11.0.10 (#86) ([98f8b4b](https://github.com/fitchmultz/pi-zai-mcp/commit/98f8b4bf0191ab95d8a8ab26b5a6415083e5b09e))

### What's Changed

- chore(deps): override transitive minimatch to 11.0.10 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/86

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.26...v0.2.27

## 0.2.26 - 2026-12-07

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- ci: standardize fleet automation refs and Node tooling (#84) ([35f8ad5](https://github.com/fitchmultz/pi-zai-mcp/commit/35f8ad533c72252fdbe229f9617ee50bb0bea5da))

### What's Changed

- ci: standardize fleet automation refs on @main by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/84
- chore(docs): audit, enforce, and ablate unstructured agent docs by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/85

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.25...v0.2.26

## 0.2.25 - 2026-12-03

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Update to Pi 1.8.0 (PEA-241) (#83) ([32601c2](https://github.com/fitchmultz/pi-zai-mcp/commit/32601c2b69a831f8b6d3d14cf338f30e106bc167))

### What's Changed

- Update to Pi 1.8.0 (PEA-241) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/83

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.24...v0.2.25

## 0.2.24 - 2026-12-02

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore: adopt Strict Oxlint and Oxfmt v5.8 (#82) ([108129e](https://github.com/fitchmultz/pi-zai-mcp/commit/108129e0e77433bed394c25f58f76899a211688a))

### What's Changed

- chore: adopt Strict Oxlint and Oxfmt v5.8 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/82

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.23...v0.2.24

## 0.2.23 - 2026-11-27

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore: raise Pi floor to 1.7.0 (PEA-240) (#81) ([9f70cfe](https://github.com/fitchmultz/pi-zai-mcp/commit/9f70cfe7fee1db391341da8c539860a224023749))

### What's Changed

- chore: raise Pi floor to 1.7.0 (PEA-240) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/81

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.22...v0.2.23

## 0.2.22 - 2026-11-25

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore: raise Pi floor to 1.6.1 (PEA-238) (#80) ([ba8a20b](https://github.com/fitchmultz/pi-zai-mcp/commit/ba8a20bdda130afda966417a6c535e7518e441d8))

### What's Changed

- chore: raise Pi floor to 1.6.1 (PEA-238) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/80

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.21...v0.2.22

## 0.2.21 - 2026-11-25

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- docs(agents): remove stale live-runtime activation hold from AGENTS.md (#78) ([e029593](https://github.com/fitchmultz/pi-zai-mcp/commit/e0295939467f425e8f9ae6ee4e75d65969176046))

### What's Changed

- docs(agents): remove stale live-runtime activation hold from AGENTS.md by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/78
- chore: enforce 2-day npm min-release-age cooldown by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/79

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.20...v0.2.21

## 0.2.20 - 2026-11-21

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- ci: pin shared automation to 788061a and pass RELEASE_APP_PRIVATE_KEY (#77) ([1913eb8](https://github.com/fitchmultz/pi-zai-mcp/commit/1913eb8180fa58da86b9f2f3d255097077b4a8ec))

### What's Changed

- ci: pin shared automation to 788061a and pass RELEASE_APP_PRIVATE_KEY by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/77

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.19...v0.2.20

## 0.2.19 - 2026-11-21

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- ci: refresh the shared automation pin to 1f78bd6 (PEA-225) (#75) ([0ecb3aa](https://github.com/fitchmultz/pi-zai-mcp/commit/0ecb3aa50ec389851d5d12e72daaa5ac61285860))

### What's Changed

- ci: refresh the shared automation pin to 1f78bd6 (PEA-225) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/75
- fix: scope runtime server state and warnings per Pi session by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/76

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.18...v0.2.19

## 0.2.18 - 2026-11-20

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore: raise Pi floor to 1.6.0 and drop Node 22 support (PEA-222) (#74) ([4b3fe21](https://github.com/fitchmultz/pi-zai-mcp/commit/4b3fe21953aeefe3894a4057ff6ca56f91521272))

### What's Changed

- chore: bump Pi floor to 1.6.0 and drop Node 22 (PEA-222) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/74

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.17...v0.2.18

## 0.2.17 - 2026-11-18

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore(quality): adopt tsrs@7.1.0-beta.tsrs2 and bump oxlint/oxfmt (#73) ([23a1e0e](https://github.com/fitchmultz/pi-zai-mcp/commit/23a1e0ef7980dd7616501f1742987ea03097e77e))

### What's Changed

- chore(quality): adopt tsrs@7.1.0-beta.tsrs2 and bump oxlint/oxfmt by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/73

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.16...v0.2.17

## 0.2.16 - 2026-11-17

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- ci: release through direct signed version commits (PEA-211) (#72) ([63348a0](https://github.com/fitchmultz/pi-zai-mcp/commit/63348a074d8a930dc538dc05813d2a6fc27154be))

### What's Changed

- ci: release through direct signed version commits (PEA-211) (1/1) by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/72

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.15...v0.2.16

## 0.2.15 - 2026-11-14

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- chore(deps): bump hono to 4.13.18 and @hono/node-server to 2.1.8 (#69) ([1b9bac0](https://github.com/fitchmultz/pi-zai-mcp/commit/1b9bac090c7f8fe45225da4008549e5d1838a3a7))

### What's Changed

- chore(deps): bump hono to 4.13.18 and @hono/node-server to 2.1.8 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/69
- Raise the Pi floor to 1.5.2 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/70

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.14...v0.2.15

## 0.2.14 - 2026-11-12

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- ci: align shared automation pins and wire release supersession inputs (#64) ([4dd8e14](https://github.com/fitchmultz/pi-zai-mcp/commit/4dd8e14082174a46f56852cf02f336698d91014c))

### What's Changed

- ci: align shared automation pins and wire release supersession inputs by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/64
- fix: require patched Node security releases by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/65

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.13...v0.2.14

## 0.2.13 - 2026-11-11

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Wake the version workflow only for release events and drop the duplicate main CI run (#62) ([056018f](https://github.com/fitchmultz/pi-zai-mcp/commit/056018fc02829b27226fc25c85defe23d6f85fd1))

### What's Changed

- Wake the version workflow only for release events and drop the duplicate main CI run by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/62

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.12...v0.2.13

## 0.2.12 - 2026-11-03

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Skip no-op releases and restate malformed remediation dispositions (#60) ([2b64cbb](https://github.com/fitchmultz/pi-zai-mcp/commit/2b64cbbb3dcc93cc0e85c214a4713211a3555850))

### What's Changed

- Skip no-op releases and restate malformed remediation dispositions by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/60

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.11...v0.2.12

## 0.2.11 - 2026-11-02

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Recheck unreported Cursor reviews in automatic releases (#57) ([604b272](https://github.com/fitchmultz/pi-zai-mcp/commit/604b272153351d3a1b5e957e105a678c7cde78e7))

### What's Changed

- Recheck unreported Cursor reviews in automatic releases by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/57

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.10...v0.2.11

## 0.2.10 - 2026-11-02

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Raise the Pi floor to 1.5.0 (#54) ([4bdd23f](https://github.com/fitchmultz/pi-zai-mcp/commit/4bdd23f4734f40ca9df83be8a1d32fa07f69aff8))

### What's Changed

- Raise the Pi floor to 1.5.0 by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/54

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.9...v0.2.10

## 0.2.9 - 2026-11-01

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Use direct Flash for necessary release remediation (#52) ([4f908e2](https://github.com/fitchmultz/pi-zai-mcp/commit/4f908e2be88c15cf8cf94061bb08d0bc7e2a48a4))

### What's Changed

- Use direct Flash for necessary release remediation by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/52

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.8...v0.2.9

## 0.2.8 - 2026-11-01

<!-- npm-release:unreleased:start -->
<!-- npm-release:unreleased:end -->

- Automate qualified npm patch releases (#50) ([616fd05](https://github.com/fitchmultz/pi-zai-mcp/commit/616fd053e3263e500f32f288b718ff0051d8cf5b))

### What's Changed

- Automate qualified npm patch releases by @fitchmultz in https://github.com/fitchmultz/pi-zai-mcp/pull/50

**Full Changelog**: https://github.com/fitchmultz/pi-zai-mcp/compare/v0.2.7...v0.2.8

## 0.2.7 - 2026-10-31

- Default GLM-5.3 Flash/FlashX vision requests to high reasoning effort while keeping thinking enabled; allow `low`, `high` or `max` through `Z_AI_VISION_REASONING_EFFORT`.
- Refresh locked runtime dependencies, use a verified patched Zod release for root vision-server installs, and clarify where to find host compatibility requirements.

## 0.2.6 - 2026-10-12

- Recover closed clients and expired HTTP sessions on the next explicit call without replaying failed tool requests; report connection state and the latest queued outcome accurately.
- Finish cancellation/timeout disposal before the next same-server request, including real vision children interrupted during initialization; keep shutdown idempotent and bounded.
- Discard unread vision stderr to prevent backpressure, and resolve every local vision source against the active Pi call's working directory while preserving remote URLs and explicit vendor configuration.
- Route China credentials to all three BigModel HTTP services and use their platform as the vision default, retaining explicit vision-mode precedence and native Pi authentication ownership.
- Bound oversized MCP/SDK failure messages with private full-output recovery files, preserve small error identity, and use native tool safety hints and UI warnings.
- Refresh GLM-5.3/Flash, endpoint, quota, media-limit and MCP guidance against current vendor documentation. Retain the Pi 1.0.0 suggested floor, four curated tools, all vision actions and existing dependency versions.

## 0.2.5 - 2026-10-12

- Override the vision server's nested MCP SDK with the patched direct SDK for repository and checked-out Git root installs; keep the vendor and public tool APIs unchanged.
- Include the canonical documentation and README diagram in npm packages.
- Document the remaining upstream npm-consumer advisory and the consumer-root override: package dependency overrides do not propagate to downstream installation roots.

## 0.2.4 - 2026-10-11

- Raise the direct MCP SDK dependency floor to 1.32.1 so npm and git installs receive the OAuth credential-isolation fix (GHSA-6qxp-vccf-f47h) for the extension's client.
- Refresh `proxy-addr` to 2.0.8 to fix IPv4-mapped IPv6 trust-subnet spoofing (GHSA-jqcg-44mw-7w3h).
- Document the remaining upstream SDK advisory: the latest vision server still pins SDK 1.26.0, but runs an MCP server over stdio, which the advisory excludes. Keep that dependency unmodified rather than break normal consumer installs with an override-only bundle.
- Keep the Node and Pi support floors unchanged.

## 0.2.3 - 2026-10-05

- Complete strict Oxlint and Oxfmt integration with reproducible locked tooling, editor settings, comment-aware suppression enforcement and a canonical acceptance/CI gate.
- Enable independent strict checked-JavaScript/TypeScript return-path analysis; preserve explicit native and exported contracts with declaration-qualified allowances.
- Keep cohesive tests exempt from size/statement limits while retaining branching/parameter limits. Permit only explained, reproduced callback/lifecycle/validator exceptions; keep unsafe types, floating promises and nearby checks blocking.
- Add real-CLI configuration regressions with precise diagnostics and fail-closed child handling, deterministic paused lifecycle guards, control-validator inputs and preserved checker limitations.
- Preserve all-checked JavaScript coverage with effective-scope and language-boundary regressions; verify semantic lint and compiler diagnostics independently.
- Reject multiline disable-comment rule smuggling and compiler-recognized suppression suffixes in the comment-aware policy gate.
- Separate cohesive curated schemas/metadata from MCP lifecycle ownership, restore native runtime equality assertions and remove redundant callback annotations without changing service behavior.
- Keep npm-owned lockfile formatting, native asynchronous ordering/cancellation, environment isolation, argument-presence semantics and all four curated tools intact.

## 0.2.2 - 2026-10-05

- Align GLM-5.3-Flash/FlashX vision sampling with Z.AI's recommended temperature 1 / top-p 0.95 while preserving explicit overrides and other-model defaults.
- Normalize custom-mode vision base URLs before the bundled client appends its request path, and raise the MCP deadline to 300 seconds to match the vendor's default vision deadline.
- Refresh GLM-5.3/Flash model, reasoning, endpoint, entitlement and usage guidance. Keep native agent configuration in Pi rather than adding a second model client.
- Strengthen evidence-oriented tool guidance: full-page reading, source citations, untrusted retrieved content and saved-output recovery. Correct the unsupported claim that shorter search summaries lower per-call MCP credits.
- Add strict type-aware Oxlint and zero-warning gates with unsafe TypeScript bans, readonly input contracts, scoped production/fixture complexity ceilings and blocking lint/TypeScript suppression guards. Repair all findings and apply the owner's final rule refinements, retaining strict void/mutation safety and narrow sequential/native interoperability allowances.
- Replace artificial auth recursion and promise-reduced vision scenarios with ordered loops; use native platform declarations instead of duplicated handle types. Document the Vitest rules' actual limits with the retained `node:test` runner.
- Keep large MCP responses safe from JavaScript spread-argument limits; verify complete private saved output with 160,000 text blocks.
- Refresh the coherent Pi 1.0.3 development snapshot and remove obsolete vulnerable development dependencies. Independently qualify latest official Pi and maintained fork, and exercise all four live MCP services with public fixtures.

## 0.2.1 - 2026-10-02

- Upgrade the bundled vision server to `@z_ai/mcp-server@0.1.5`, adopting its upstream `glm-5.3-flash` model and 131,072-token output limit (previously `glm-4.6v` and 32,768). No old-model override or lower cap is imposed.
- Disclose the higher potential output cost ceiling. Offline startup/tool and intercepted-child checks pass; live model availability, pricing and paid calls remain unverified.
- Scope the vision subprocess environment to the selected Z.ai credential, safe platform variables and explicit vendor options, including the user's `ZAI_MCP_LOG_PATH` logging destination. Unrelated provider credentials and Node preload hooks no longer reach the child; placeholder keys cannot borrow another provider's token.
- Save full truncated outputs in unique private directories (0700) with exclusive owner-only files (0600), including on shared-temp platforms with umask 022.
- Verify both boundaries through native tool execution, a loopback MCP fixture and an offline real vision child. No paid service request is made.
- Refresh the locked MCP SDK to 1.31.0 and Hono node-server to 2.1.3, retaining the Node>=22.19 floor and optional wildcard host peers.

## 0.2.0 - 2026-10-01

- Modernize the development cohort and suggested support floor to Pi 1.0.0, retaining optional wildcard host peers and all four curated paid MCP workflows.
- Use the root `StringEnum` export and current host registry authentication. Preserve explicit service-key alias precedence, built-in/global/China provider ordering and configured Z.AI catalog aliases; remove duplicate credential-file parsing and synchronous auth-command execution.
- Expose bounded existing curated outcomes through native `outputSchema`/`structuredContent`, without raw/private MCP result expansion.
- Cancel owned connections/calls and make teardown idempotent; late setup and queued work cannot publish clients after shutdown/replacement.
- Use native renderer error state so failed calls are labeled failed rather than done; preserve bounded failure text.
- Refresh existing production transitive dependency patches required by the normal `npm audit --omit=dev` gate; keep the bundled vision server and transport APIs unchanged.

## 0.1.21 - 2026-08-21

### Fixed

- replaced the `socket-firewall.workos.dev` proxy URLs that leaked into `package-lock.json` (dependency updates made behind a corporate proxy) with `registry.npmjs.org` URLs; integrity hashes are unchanged, so installs from any network work again
- note: the 0.1.20 npm publish silently failed for this reason, so npm jumped from 0.1.19 directly to 0.1.21

## 0.1.20 - 2026-08-09

### Security

- resolved all `npm audit` production findings: bumped `@modelcontextprotocol/sdk` to 1.30.0 with patched transitive `fast-uri`, `ip-address`, and `hono`, and forced `@hono/node-server` >= 2.0.12 tree-wide via npm `overrides`; `@z_ai/mcp-server` stays 0.1.4 (newest) instead of the downgrade `npm audit fix --force` proposed
- verified the upgraded tree against real behavior: stdio spawn of the bundled `zai-mcp-server`, a full MCP initialize handshake, and `tools/list` returning the complete vision toolset

## 0.1.19 - 2026-07-16

### Changed

- refreshed the tested Pi development lock and compatibility guidance to 0.80.9; the MCP tools do not use the removed SDK model/auth options

## 0.1.18 - 2026-07-14

### Changed

- refreshed the tested Pi development lock and compatibility guidance to 0.80.7

## 0.1.17 - 2026-07-11

### Fixed

- raced Pi cancellation against the full MCP connection lifecycle and close failed/cancelled transports, preventing leaked HTTP connections or vision child processes before retry
- bounded remote HTTP session termination during shutdown and always close transports so reload/exit cannot hang on the DELETE request
- matched the Pi 0.80.6 five-argument tool execute contract explicitly across all four curated tools

### Changed

- updated the tested Pi development baseline and compatibility guidance to 0.80.6
- refreshed local Pi/type dependencies and added smoke assertions for execute order and prompt-routing metadata across all declared tool entrypoints

## 0.1.16 - 2026-07-02

### Fixed

- resolved the auth.json key fallback through all Z.ai providers instead of only the built-in `zai` provider; the extension now also recognizes the built-in `zai-coding-cn` (China) provider, the `ZAI_CODING_CN_API_KEY` env var, and custom `models.json` providers whose `baseUrl` points at a Z.ai / Zhipu (BigModel) endpoint

### Validation

- ran `npm run ci`
- added focused smoke coverage for `zai-coding-cn`, `ZAI_CODING_CN_API_KEY`, and custom `models.json` Z.ai provider key fallback

## 0.1.15 - 2026-06-27

### Changed

- split the package manifest into per-server extension entrypoints (`zai-mcp-search`, `zai-mcp-reader`, `zai-mcp-zread`, `zai-mcp-vision`) plus a status-command entrypoint so `pi config` can toggle MCP servers independently

### Validation

- ran `npm run ci`
- ran focused Pi split-entrypoint status smokes

## 0.1.14 - 2026-06-26

### Changed

- defaulted `z_ai_search.content_size` to `high` while preserving explicit `medium` for lower quota use

### Validation

- ran `npm run ci`

## 0.1.13 - 2026-06-25

### Added

- added a best-effort fallback to pi's stored `zai` provider key in `auth.json` when `Z_AI_API_KEY` and `ZAI_API_KEY` are unset, while preserving env-var precedence

### Fixed

- resolved the API-key fallback through pi's actual agent directory (`getAgentDir()` / `PI_CODING_AGENT_DIR`) instead of assuming `<config>/agent/auth.json`

### Validation

- ran `npm run ci`
- ran `npm run release:dry-run`
- ran isolated pi package-load smokes with `PI_CODING_AGENT_DIR` and `pi install -l --approve /Users/mitchfultz/Projects/AI/pi-zai-mcp`

## 0.1.12 - 2026-06-24

### Fixed

- stopped storing raw MCP responses in pi tool result details after truncating model-visible output, preventing large web/reader/vision payloads from bloating session JSONL
- refreshed production dependency locks so the MCP SDK resolves to a patched `hono` release and `npm audit --omit=dev` is clean
- hardened `/zai-mcp-status` output so protocol modes do not write direct status JSON to stdout
- normalized Pi-style leading `@` on Z.AI vision path arguments before forwarding them to MCP

### Changed

- updated the README compatibility baseline to pi `0.80.2`
- added a lightweight smoke script and `npm run ci` validation entrypoint for tool registration, server filtering, status-mode output, missing-key failure, truncation metadata, and vision path normalization

### Validation

- ran `npm run release:dry-run`
- ran an isolated Pi RPC package-load and `/zai-mcp-status` smoke with pi `0.80.2`
- ran a real `z_ai_search` smoke and confirmed raw MCP responses are not stored in tool result details

## 0.1.11 - 2026-06-23

### Changed

- updated the local pi development baseline to `@earendil-works/*` `0.80.1` and refreshed the npm lockfile
- refreshed the README compatibility note
- moved the `StringEnum` import to `@earendil-works/pi-ai/compat`, matching the Pi 0.80 source typechecking migration guidance

### Validation

- Pending in this release train.

## 0.1.10 - 2026-06-22

### Changed

- updated the local pi development baseline to `@earendil-works/*` `0.79.10` and refreshed the npm lockfile
- refreshed the README compatibility note and removed the obsolete `.pi-fleet-tested-version` marker

### Validation

- ran `npm run typecheck` and an isolated Pi package-load smoke under pi `0.79.10`

## 0.1.9 - 2026-06-17

### Fixed

- Corrected the README compatibility note to the current tested pi baseline `0.79.1` (tracked in `.pi-fleet-tested-version`) instead of the stale `0.78.1`.

### Validation

- doc-only release; ran `npm run typecheck` and confirmed the README baseline matches `.pi-fleet-tested-version`.

## 0.1.8 - 2026-06-17

### Changed

- Refactored tool registration: collapsed the four per-tool `register*Tool` functions into one data-driven `registerCuratedTool` registrar backed by a `REGISTRARS` map keyed by server id, so adding a server is one map entry instead of a new function plus registration branches.
- Replaced the `zreadArgs` and `visionArgs` if-ladders with declarative action-argument tables and a single `buildArgs` helper.
- Removed the no-op `zreadToolName`/`visionToolName` pass-through wrappers; the action string is used directly as the upstream MCP tool name.

### Fixed

- Synced the MCP client `version` metadata with `package.json` (previously a hardcoded `0.1.6` that drifted behind the published version) by reading it through the existing `createRequire`.

### Validation

- ran `npm run typecheck` and a full Z.AI capability smoke: `z_ai_search`, `z_ai_reader`, all three `z_ai_zread` actions, and all eight `z_ai_vision` actions through the refactored registration and argument tables under pi `0.79.4`.

## 0.1.7 - 2026-06-15

### Changed

- updated the local pi development baseline to `@earendil-works/*` `0.79.4` and refreshed the npm lockfile

### Validation

- ran `npm run typecheck`, fake-pi load/registration smoke, and a bounded Z.AI search smoke under pi `0.79.4`

## 0.1.6 - 2026-06-05

### Changed

- Replaced generic MCP list/call tools and per-upstream-tool wrappers with four curated pi tools: `z_ai_search`, `z_ai_reader`, `z_ai_zread`, and `z_ai_vision`.
- Moved upstream MCP tool names behind stable pi-facing actions and arguments to reduce tool context bloat and agent confusion.
- Refreshed README coverage and tool-reference docs against the 2026-06-05 Z.AI GLM-5.2, agent, MCP, and coding-agent best-practice docs.
- Clarified `/zai-mcp-status` output so lazy, not-yet-opened server connections are not mistaken for unavailable tools.
- Added compact custom TUI renderers with Ctrl+O expansion, bounded output previews, and JSON syntax highlighting for Z.AI tool results.
- Increased the default MCP timeout to 180 seconds because vision and repository-search actions can exceed 30 seconds in normal use.
- Added immediate progress updates and per-server MCP call serialization so long calls show a useful TUI card early and concurrent calls do not contend for the same upstream transport.
- Switched tool enum schemas to pi's Google-compatible `StringEnum` helper and added the matching `@earendil-works/pi-ai` peer/dev dependency alignment.
- Changed upstream MCP `isError` responses to fail pi tool calls, made queued calls cancellation-aware, and guarded `/zai-mcp-status` output for non-UI modes.
- Tightened collapsed tool-call summaries so long URLs stay compact in the TUI.

## 0.1.5 - 2026-06-04

### Changed

- Updated the local pi package baseline to `@earendil-works/pi-coding-agent` `0.78.1` and regenerated the npm lockfile while keeping pi runtime peers as optional wildcards.
- Reviewed the pi `0.78.1` changelog, extension docs, package docs, and current extension examples; no hard pi version requirement was added.
- Tightened Z.ai server-id tool schemas to enum schemas that are friendlier to provider tool-calling implementations.
- Removed the runtime `npx` fallback for the bundled vision MCP server and now launches the installed `@z_ai/mcp-server` entrypoint with the current Node.js runtime.
- Dropped the unused direct `@earendil-works/pi-ai` package peer/dev dependency because this extension imports only `@earendil-works/pi-coding-agent` and `typebox` from pi runtime packages.

## 0.1.4 - 2026-05-28

### Changed

- Updated the local pi package baseline to `@earendil-works/*` `0.77.0` and regenerated the npm lockfile.
- Kept pi runtime packages as optional wildcard peers and removed the Node.js engine upper bound so future pi releases are not blocked at install time.
- Reviewed the pi `0.77.0` changelog; no extension API migrations were required.

## 0.1.3 - 2026-05-27

### Changed

- Updated the local pi package baseline to `@earendil-works/*` `0.76.0` and regenerated the npm lockfile.
- Reviewed the pi `0.76.0` changelog; no extension API migrations were required.

## 0.1.2 - 2026-05-23

### Changed

- Updated the local pi package baseline to `@earendil-works/*` `0.75.5` and regenerated the npm lockfile.
- Reviewed the pi `0.75.5` changelog and package guidance; peer dependencies remain aligned with pi package best practices.

## 0.1.1 - 2026-05-18

### Changed

- Updated the local pi package baseline to `@earendil-works/*` `0.75.3`, including the Node.js `>=22.19.0` runtime floor and refreshed npm lockfile.
- Ignored local `.cueloop/` runtime state.

## 0.1.0 - 2026-05-11

### Added

- Initial public release of `pi-zai-mcp`.
- Pi package extension entrypoint for Z.ai MCP tools.
- Generic MCP tool discovery and call tools for search, reader, zread, and vision servers.
- Dynamic wrapper registration for discovered Z.ai MCP tools.
- Output truncation to pi's standard 50 KB / 2000 line limits with full output saved to a temp file.
- Release metadata, MIT license, and npm/GitHub install documentation.

### Changed

- Package layout now uses a conventional `extensions/` entrypoint for public pi package installs.
- Z.ai MCP discovery no longer runs by default during extension startup; call `z_ai_mcp_list_tools` or set `Z_AI_MCP_AUTO_DISCOVER=1` to discover wrappers.

### Security

- Vision MCP server execution is pinned to `@z_ai/mcp-server@0.1.4` when the local dependency is unavailable.
