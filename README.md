<div align="center">

<img src="docs/brand/app-icon-512.png" alt="DSHM" width="112" />

# DSHM

**DeepSeek Harness, running locally on HarmonyOS**

</div>

> **DSHM Beta 0.1** (`v0.1.0-beta.1`)
>
> A self-contained HarmonyOS app that runs the DeepSeek Harness Host inside the
> application process and opens the official DSH web UI in ArkWeb. The Node Host
> is jitless; agent-generated compute is sent to a separate ArkWeb JIT view.
>
> Upstream project: [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)

---

## What DSHM is

DSHM packages:

- an embedded **Node 24.22.3** runtime (`libnode`, built for OpenHarmony arm64),
- the **DSH core** (`0.2.3-alpha.2+dshm.1`) and its plugins,
- a native HarmonyOS shell that hosts the DSH web UI in ArkWeb,
- a separate **ArkWeb compute view** for JIT-accelerated agent JavaScript.

The Host listens only on `127.0.0.1`. The app owns its workspace and does not
depend on a desktop, a system Node installation, or a shell.

## Current capabilities

| Area | Status |
|---|---|
| DSH web UI in ArkWeb | working |
| Embedded Node Host (jitless) | working |
| `webview_run` — agent JS in ArkWeb JIT | working |
| `readFile` / `writeFile` in the compute worker | working |
| `serve_node` — static loopback HTTP server in the Host | working |
| App-owned workspace + file import | working |
| sharp/libvips image attachments | working |
| Model setup via API key / custom provider | working |
| Read-only / workspace-write / full-access presets | working (`只读` restored) |
| Right-sidebar browser | iframe over ArkWeb |
| Background execution | not enabled |
| Shell / busybox UI | removed; no usable shell |
| Separate Node process | not possible in this sandbox |
| DeepSeek account login UI | removed |

## Architecture

```text
DSHM HAP
├─ ArkWeb main view
│   └─ official DSH web UI (127.0.0.1:3120)
├─ ArkWeb compute view (separate renderer)
│   └─ JIT worker for webview_run
├─ native shell (ArkUI)
│   ├─ workspace picker / import / export
│   └─ ComputeView, window and permission plumbing
└─ Host Node process (in-process libnode, --jitless)
    ├─ DSH core + plugins
    ├─ webcompute loopback page/service
    └─ serve_node static server
```

The Host is one embedded Node instance. `serve_node` does **not** spawn a second
Node process; it starts an HTTP server in the existing Host. External process
execution is denied by the app sandbox.

## Permissions

Beta 0.1 deliberately keeps the surface small.

**Phone — 3**

```text
ohos.permission.INTERNET
ohos.permission.STORE_PERSISTENT_DATA
ohos.permission.READ_PASTEBOARD
```

**Entry (tablet / 2in1) — 5**

```text
ohos.permission.INTERNET
ohos.permission.PREPARE_APP_TERMINATE
ohos.permission.STORE_PERSISTENT_DATA
ohos.permission.READ_PASTEBOARD
ohos.permission.WINDOW_TOPMOST
```

Removed: all file permissions (`ACCESS_USER_FULL_DISK`,
`FILE_ACCESS_PERSIST`, `READ_WRITE_*_DIRECTORY`), background-running,
running-lock, microphone, vibrate, network-info, and native-execution ACLs
(`CUSTOM_SANDBOX`, `ALLOW_EXTERNAL_NATIVE_CODE`, kernel execution permissions).

Workspaces are app-owned (`Download/<bundle>` or the sandbox), and user files
are imported through a picker into that workspace.

## Python is deprecated

The in-process `python` tool still exists for compatibility, but **Python is
deprecated in DSHM**:

- it runs in the jitless Host and is much slower than ArkWeb JavaScript for
  numeric/loop-heavy work;
- no third-party package set is preinstalled; NumPy/Pillow/lxml/OpenCV are not
  a supported runtime baseline;
- `pip`/network package installation is not guaranteed;
- compute and image work should use `webview_run` and browser APIs instead.

The Python bridge, CPython archive, and libpython are **optional legacy
artifacts**. They are not required for the Beta 0.1 core feature set, but they
are kept for users who explicitly use the deprecated tool.

## Build requirements

The repository does **not** track generated native binaries.

| Required artifact | Location | How to obtain |
|---|---|---|
| Node 24.22.3 OpenHarmony `libnode.so.137` | `hostruntime/libs/arm64-v8a/` | `node tools/build-node-ohos.sh`; OHOS SDK with hybrid clang 18.1.3 and libc++ 15 |
| DSH core zip | `hostruntime/.../resfile/` | `node tools/pack-core.mjs` |
| sharp + libvips closure | `hostruntime/libs/arm64-v8a/` | `node tools/collect-libvips.mjs` after `pack-core` |
| HAP/HSP signing | local DevEco `.sign/` | DevEco Studio; never committed |
| Python, optional/deprecated | `hostruntime/libs` + `resfile/toolchain/python` | `node tools/place-toolchain.mjs` after downloading CPython 3.12.14 |

### Optional legacy Python archive

```text
https://github.com/astral-sh/python-build-standalone/releases/download/20260901/cpython-3.12.14%2B20260901-aarch64-unknown-linux-musl-install_only_stripped.tar.gz
sha256 a0ad6f01b9204eba573a08927097b78143c564f98bea68a41ea1e172f041da3a
```

Save as:

```text
third_party/python/cpython-3.12.14-aarch64-musl-install_only_stripped.tar.gz
```

The app runtime does not need an executable `bin/python3.12`; the deprecated
tool uses the in-process libpython bridge.

## Build sequence

```bash
# Node runtime
node tools/build-node-ohos.sh

# Core tree + DSHM plugins
node tools/pack-core.mjs

# sharp/libvips closure for image attachments
node tools/collect-libvips.mjs

# Optional: only if keeping the deprecated Python tool
node tools/place-toolchain.mjs

# Offline checks
node tools/check-permission-surface.mjs
node tools/check-webcompute-bridge.mjs
node tools/check-serve-node.mjs
node tools/check-native-closure.mjs
```

Then build/sign the HAP and shared HSP in DevEco Studio.

### Large local artifacts (ignored)

```text
hostruntime/libs/
hostruntime/src/main/resources/resfile/dsh-core-*.zip
hostruntime/src/main/resources/resfile/toolchain/
third_party/
dist/
entry/src/main/cpp/node-headers/
```

These are build inputs/outputs. Do not commit them. The largest generated files
are the Node shared library, libvips/sharp closure, the core zip, and the
optional CPython archive.

## Repository layout

| Directory | Purpose |
|---|---|
| `phone/` | phone HAP shell, ArkUI pages, ComputeView |
| `entry/` | tablet / 2in1 HAP shell |
| `hostruntime/` | shared HSP: Node, core extraction, native libs, HSP manifest |
| `hostcore/` | Host entrypoint, profile, and DSHM plugins |
| `appstate/`, `platform/`, `dshcompat/` | client state, native capabilities, protocol facts |
| `tools/` | Node build, core packing, toolchain, gates |
| `docs/` | Beta notes, design, evidence |

## Known limitations

- **No separate Node process**: `node` is not executable in the sandbox; there
  is one embedded libnode per Host process.
- **No shell/busybox**: the Shell tab is removed; `serve_node` is static only.
- **No background Host**: `KEEP_BACKGROUND_RUNNING`/`RUNNING_LOCK` are absent;
  backgrounding may suspend `serve_node`.
- **No native PTY/ELF execution**: native-execution ACLs were removed.
- **No DeepSeek account login UI**: configure an API key/custom provider.
- **Read-only preset is approval-backed, not kernel-enforced**: the device has
  no OS confinement backend.
- **No generated native payload is tracked**: a clean clone must perform the
  download/build steps above before building the HSP. Small existing test
  assets remain in the repository.

## Beta 0.1

Release notes and exact artifact instructions:
[docs/BETA-0.1.md](docs/BETA-0.1.md).

Tag: `v0.1.0-beta.1`.

## License and upstream

See [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

DSHM is an independent port. DeepSeek Harness, dsh, and their trademarks and
copyrights belong to their respective owners. Upstream:
[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness).
