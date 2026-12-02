# DSHM Beta 0.1

**Label:** `v0.1.0-beta.1` · Git tag / GitHub prerelease  
**App identity:** `com.dshm.dshmbeta` (local beta)  
**App version:** 1.1.8 (kept for upgrade compatibility; this is the Beta 0.1 source cut)  
**Core:** 0.2.3-alpha.2+dshm.1

This beta is the ArkWeb-JIT / reduced-permission cut of DSHM. It keeps the
Node host jitless and moves agent-generated compute into a separate ArkWeb
view. A large part of this branch is about **not** shipping permissions or
native binaries we cannot actually use on the device.

---

## What is in this beta

- `webview_run`: agent JavaScript runs in an ArkWeb JIT compute view through a
  loopback page and a Blob Worker.
- `readFile` / `writeFile` binary helpers in the compute worker.
- `serve_node`: static localhost HTTP server in the **existing Host Node**
  process; the right-sidebar browser can open it.
- App-owned workspace picker (Download/<bundle> or sandbox) plus file import.
- Permission surface:
  - phone: `INTERNET`, `STORE_PERSISTENT_DATA`, `READ_PASTEBOARD`
  - entry: those three plus `PREPARE_APP_TERMINATE`, `WINDOW_TOPMOST`
- DeepSeek account/login UI removed; model setup uses API-key/custom model.
- Read-only agent permission preset restored (`只读` / `工作区内修改` / `完全权限`).
- Right-sidebar Shell tab removed (no usable shell/busybox).
- Pinch zoom disabled on the main WebView.

## What is deliberately not included

- No separate Node process: the app sandbox has no executable `node`, and
  `execve` for external binaries is denied.
- No shell/busybox UI: `/system/bin/sh` and `toybox` exist, but the app cannot
  exec them; the guest-VM assets are not part of this build.
- No background execution: `KEEP_BACKGROUND_RUNNING` / `RUNNING_LOCK` are not
  declared, so backgrounding can suspend the Host and `serve_node`.
- No native PTY/ELF execution ACLs (`CUSTOM_SANDBOX`,
  `ALLOW_EXTERNAL_NATIVE_CODE`, kernel execution permissions).
- No DeepSeek account login/credits onboarding in the UI.
- No tracked large binaries (see below).

---

## Binary download / build requirements

The repository intentionally does **not** track the generated native payload.
The following are required locally; all of them are `.gitignore`d.

| Artifact | Where it goes | How to obtain |
|---|---|---|
| Node 24.22.3 OHOS `libnode.so.137` | `hostruntime/libs/arm64-v8a/` (or `entry/libs` during build) | `node tools/build-node-ohos.sh` with the OHOS SDK/sysroot and hybrid clang 18.1.3; see `tools/node-runtime/` |
| Python 3.12.14 + `libpython3.12.so.1.0` | `hostruntime/.../resfile/toolchain/python/` and `hostruntime/libs/arm64-v8a/` | **optional / deprecated**: only for the legacy `python` tool; `place-toolchain` + archive URL below |
| sharp + 45 libvips libraries | `hostruntime/libs/arm64-v8a/` | `node tools/collect-libvips.mjs` after `pack-core` |
| DSH core zip | `hostruntime/.../resfile/dsh-core-0.2.3-alpha.2+dshm.1-openharmony-arm64.zip` | `node tools/pack-core.mjs` |
| HAP/HSP signing profile | DevEco Studio `.sign/` | local DevEco configuration; not tracked |

### CPython archive (optional, deprecated)

```text
https://github.com/astral-sh/python-build-standalone/releases/download/20260901/cpython-3.12.14%2B20260901-aarch64-unknown-linux-musl-install_only_stripped.tar.gz
sha256 a0ad6f01b9204eba573a08927097b78143c564f98bea68a41ea1e172f041da3a
```

Save it as:

```text
third_party/python/cpython-3.12.14-aarch64-musl-install_only_stripped.tar.gz
```

**Python is deprecated in DSHM.** The `python` tool remains available for
compatibility, but it is not a recommended execution path. The CPython archive
and `libpython` are not required for the Beta core feature set; build them only
if you intentionally keep the deprecated tool.

`place-toolchain.mjs` copies/normalizes the archive into the HSP and extracts
`libpython3.12.so.1.0`. The `bin/python3.12` executable is not used by the
in-process bridge; it need not be exec-able.

### Node

```text
Node source: https://nodejs.org/dist/v24.22.3/node-v24.22.3.tar.xz
```

Build requirements are the HarmonyOS SDK/NDK (arm64 sysroot, libc++ 15) and a
host clang that can target arm64. The build is `--jitless`; do not enable JIT.
The scripts in `tools/node-runtime/` apply all known libc++15/OHOS patches.

### Build sequence

```bash
# 1. Node runtime (once per machine)
node tools/build-node-ohos.sh

# 2. Core zip (includes all DSHM plugins)
node tools/pack-core.mjs

# 3. Optional only: deprecated Python tool payload
node tools/place-toolchain.mjs

# 4. sharp/libvips closure into the HSP libs
node tools/collect-libvips.mjs

# 5. Optional local checks
node tools/check-native-closure.mjs
node tools/check-serve-node.mjs
node tools/check-webcompute-bridge.mjs
node tools/check-permission-surface.mjs
```

Then build/sign the HAP and shared HSP in DevEco Studio. The phone HAP is
installable independently of the entry/tablet HAP; both share `hostruntime`.

## Large generated artifacts: do not commit

Ignored by `.gitignore`:

```text
hostruntime/libs/
hostruntime/src/main/resources/resfile/dsh-core-*.zip
hostruntime/src/main/resources/resfile/toolchain/
third_party/
dist/
entry/src/main/cpp/node-headers/
```

The largest local artifacts are the Node shared library, the libvips closure,
the packed core zip, and (only if enabled) the optional CPython archive.
They are build inputs/outputs, not source. If a CI cache is used, key it by the Node version and the lockfile/recipe.

## Beta limitations

- **Foreground only**: no background-running permission; `serve_node` and the
  Host are suspended when the app is backgrounded.
- **No shell**: static `serve_node` only; no server-side Node execution.
- **No separate Node**: one embedded libnode per Host process.
- **No native JIT**: WebView computes with ArkWeb JIT; Host JS is jitless.
- **No account login**: use API key/custom model configuration.
- **Read-only is not kernel-enforced**: no OS confinement backend; the preset
  uses approval-level fallback.

## License / third-party

This repository remains under its existing license. Bundled or downloaded
third-party components keep their own licenses (Node, optional legacy CPython,
libvips/sharp, and the DSH packages); do not redistribute binaries without
checking those terms.
