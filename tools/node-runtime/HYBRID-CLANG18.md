# Building Node 24.4.0 for OHOS arm64 with a hybrid clang 18 toolchain

Status: **experimental, local build finding (2026-12-02).** These are not upstream
Node or OpenHarmony support claims. They document the minimum set of versions,
flags and source patches that got `node v24.4.0` past V8/ICU/OpenSSL and into the
final `libnode` sources with the public OpenHarmony 6.1 SDK.

## TL;DR

The OpenHarmony 6.1 SDK ships **clang 15.0.4 + libc++ 15.0.4**. That toolchain
cannot compile Node 24.4's V8/libc++ usage. The working combination is:

| Component | Version / source |
|---|---|
| Node source | **v24.4.0** |
| Target sysroot / libc++ / compiler-rt | OpenHarmony **6.1-Release** SDK (`ohos-sdk-windows_linux-public.tar.gz`) |
| C/C++ frontend | Ubuntu **clang 18.1.3** (`/usr/lib/llvm-18/bin/clang{++}`) |
| Linker | Ubuntu **lld 18.1.3** (`ld.lld`) |
| Headers for `arm_neon.h` etc. | clang **18** resource-dir `include/` |
| Target crt/builtins | SDK clang **15.0.4** resource-dir `lib/aarch64-linux-ohos/` |
| Host toolchain | gcc/g++ **13.3**, GNU Make **4.3**, Python **3.12** |
| Host | Ubuntu 24.04 on WSL2, 8 cores, 14 GB RAM |
| Build parallelism | `-j4` (4 P-cores; thermally limited laptop) |

The DevEco / HarmonyOS 7 SDK is **also LLVM 15.0.4** — downloading the 3.4 GB
OpenHarmony 7 SDK was therefore not expected to remove the clang-15 limitations
(and was not needed for the hybrid below).

## Why the SDK clang 15 fails

1. **P0634 (implicit `typename`)** — V8 12.x uses C++20 implicit `typename` in
   dependent contexts; clang 15 does not implement it. This produces a flood of
   “missing ‘typename’ prior to dependent type name”.
2. **libc++ 15 incomplete ranges** — `std::ranges::replace/find_if/stable_sort/any_of`
   are hidden behind `_LIBCPP_HAS_NO_INCOMPLETE_RANGES` unless
   `_LIBCPP_ENABLE_EXPERIMENTAL` is defined.
3. **libc++ 15 is missing pieces Node 24.4 expects** — `std::make_unique_for_overwrite`,
   `std::ranges::elements_view`, `std::ranges::keys_view`, `std::views::values`,
   `std::views::split`.
4. **The C library hides some POSIX declarations** — with
   `-D_POSIX_C_SOURCE=200112`, OHOS `dirent.h` does not declare `seekdir`/`telldir`
   (uvwasi needs them). Defining global `-D_GNU_SOURCE` fixes that but makes
   OpenSSL select the GNU `strerror_r` (`char *`) while OHOS musl returns `int`.
5. **The SDK resource dir is too old for clang 18** — clang 18's codegen plus
   clang 15's `arm_neon.h` loses bfloat16/AES intrinsics used by V8/Highway.
6. **Huge static archives** — `do_cmd` logs the whole `ar` command line through
   `printf`, which exceeds the per-argument limit on V8's `/OpenSSL` archives
   (`printf: Argument list too long`).

## Wrapper scripts (the core of the fix)

They replace the SDK's two cross wrappers:

```
$BUILD_HOME/ohos/sdk/native/llvm/bin/aarch64-unknown-linux-ohos-clang
$BUILD_HOME/ohos/sdk/native/llvm/bin/aarch64-unknown-linux-ohos-clang++
```

Original files are kept as `*.sdk15`.

### `aarch64-unknown-linux-ohos-clang++`

```sh
#!/bin/sh
H=/home/lianzheyuan/playground/DSH/harmony/.build-home/ohos
LLVM=$H/sdk/native/llvm
SYS=$H/sdk/native/sysroot
LLD=/home/lianzheyuan/playground/DSH/harmony/.cache/lldroot/usr/lib/llvm-18/bin
export PATH="$LLD:$PATH"
exec /usr/lib/llvm-18/bin/clang++ \
  --target=aarch64-linux-ohos \
  --sysroot="$SYS" \
  -D__MUSL__ \
  -D_LIBCPP_ENABLE_EXPERIMENTAL \
  -std=gnu++20 \
  -resource-dir="$H/hybrid-res" \
  -stdlib=libc++ \
  -nostdinc++ \
  -isystem "$LLVM/include/libcxx-ohos/include/c++/v1" \
  -L"$LLVM/lib/aarch64-linux-ohos/c++" \
  -L"$LLVM/lib/aarch64-linux-ohos" \
  -fuse-ld=lld \
  "$@"
```

### `aarch64-unknown-linux-ohos-clang`

```sh
#!/bin/sh
H=/home/lianzheyuan/playground/DSH/harmony/.build-home/ohos
LLVM=$H/sdk/native/llvm
SYS=$H/sdk/native/sysroot
LLD=/home/lianzheyuan/playground/DSH/harmony/.cache/lldroot/usr/lib/llvm-18/bin
export PATH="$LLD:$PATH"
exec /usr/lib/llvm-18/bin/clang \
  --target=aarch64-linux-ohos \
  --sysroot="$SYS" \
  -D__MUSL__ \
  -resource-dir="$H/hybrid-res" \
  -fuse-ld=lld \
  "$@"
```

Do **not** add `-D_GNU_SOURCE` to these wrappers globally.

### Hybrid resource dir `$H/hybrid-res`

```
include                         -> /usr/lib/llvm-18/lib/clang/18/include
lib/aarch64-linux-ohos          -> $LLVM/lib/clang/15.0.4/lib/aarch64-linux-ohos
```

Inside the SDK 15 target lib dir, two symlinks are needed because upstream clang
looks for the generic Linux names while the OHOS driver named them differently:

```sh
ln -s clang_rt.crtbegin.o .../lib/clang/15.0.4/lib/aarch64-linux-ohos/crtbeginS.o
ln -s clang_rt.crtend.o   .../lib/clang/15.0.4/lib/aarch64-linux-ohos/crtendS.o
```

Result: clang 18 frontend and clang 18 `arm_neon.h`, but OHOS 6.1 sysroot, libc++ 15
headers/libs, and compiler-rt/crt from the SDK — so the produced ABI is still the
SDK's `aarch64-linux-ohos`/musl ABI.

## Source and generated-makefile patches

| File | Change | Why |
|---|---|---|
| `deps/v8/src/base/vector.h` | `std::make_unique_for_overwrite<T[]>(size)` → `std::unique_ptr<T[]>(new T[size])` | missing in libc++ 15 |
| `deps/uvwasi/src/uvwasi.c` | add `extern void seekdir(DIR *, long); extern long telldir(DIR *);` under `__MUSL__`/`__OHOS__` | hidden by `_POSIX_C_SOURCE=200112`; avoids global `_GNU_SOURCE` |
| `src/util.h`, `src/util-inl.h` | delete the `std::ranges::elements_view` `ToV8Value` overload | libc++ 15 has no `elements_view`; the overload is unused (the only apparent caller passes `std::string_view`) |
| `src/node_builtins.h`, `.cc` | `GetBuiltinIds()` returns `std::vector<std::string>` instead of `std::ranges::keys_view<…>` | missing in libc++ 15 |
| `src/node_options-inl.h` | replace `equal_range(...) \| std::views::values` + `ranges::for_each` with a loop over `equal_range` (`impl_it->second`) | missing `std::views::values` |
| `src/node_v8_platform-inl.h` | replace `std::views::split(text, ","sv)` with a manual comma split into `std::vector<std::string_view>` | missing `std::views::split` |
| `out/Makefile` (generated) | `cmd_alink_thin = $(file >$@.rsp,$(filter %.o,$^)) rm -f $@ && $(AR.$(TOOLSET)) crs $@ @$@.rsp` | avoids `printf: Argument list too long`; GNU `ar @file` accepts the space-separated list |
| `out/deps/openssl/openssl.target.mk` (generated) | if needed, use `$(call create_archive,$@,$(filter %.o,$^))` for `libopenssl.a` | same archive-size problem, before the global recipe change |

Generated makefiles are recreated by Node's `configure`. On a fresh build they must
be patched again after `configure` and before `make`.

## Build commands

```bash
# 1) Public OpenHarmony SDK (2.5 GB) — no account needed
cd dshm
export HOME=$PWD/.build-home
OHOS_SDK_VER=6.1-Release bash tools/node-runtime/fetch-ohos-sdk.sh

# 2) Install wrapper + hybrid resource dir (commands above), then:
export NODE_VER=v24.4.0
export JOBS=4
bash tools/node-runtime/build-node-ohos.sh

# 3) Incremental resume after a patch:
cd "$HOME/ohos/node-v24.4.0" && make -j4
```

Host packages used by the hybrid: Ubuntu `clang-18` and `lld-18`
(`/usr/lib/llvm-18/bin/clang{++}`, `ld.lld`). The SDK's own `llvm-ar`/`ranlib`/`strip`
are not needed; only clang and lld come from the host.

## Verification

```bash
readelf -h out/Release/libnode.so.*   # ELF64, AArch64, DYN
readelf -d out/Release/libnode.so.*   # SONAME libnode.so.137 for Node 24
readelf -l out/Release/libnode.so.*   # no PT_INTERP
nm -D out/Release/libnode.so.* | grep -E ' napi_| node_module_register'
```

For Node 24.x the expected soname is `libnode.so.137`; the DSHM app's CMake scans
for `libnode.so.137` / `libnode.so.127` / `libnode.so`, so either Node-24 soname is
picked up.

## Caveats

- This is a **hybrid, unofficially supported toolchain**. It mixes clang 18 codegen
  with libc++/compiler-rt 15 and was validated by compiling, not by a full runtime
  test yet.
- libc++ 15 remains the ABI constraint. Any future Node code using newer C++20/23
  library facilities may need another patch or a newer libc++ (which would change
  the runtime ABI story).
- `@deepseek-ai/dsh@0.2.3-alpha.2` declares `engines.node = "^24.22.3 || >=26.13.1"`.
  The shipped DSHM libnode is a 24.x below that range and `hostcore` has no hard
  version gate, so this build is in the same position as the shipped one — but if
  the core starts enforcing `engines`, this artifact will not satisfy it.
- The build must stay at `-j4` on this laptop: 4 P-cores hit the thermal/power wall;
  more jobs mostly add heat and lower clocks.
- No phone/device step is involved in any of the above.
