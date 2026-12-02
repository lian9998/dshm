#!/usr/bin/env bash
# Apply the libc++-15 source patches that Node 24 needs but OHOS 6.1 libc++ lacks.
#
# Target: Node v24.22.3 (also works for v24.4.0) built with the hybrid clang 18
# frontend against the OHOS 6.1 sysroot/libc++ 15. Keep this script idempotent:
# build-node-ohos.sh runs it on every configure, including after a resume.
#
# What is patched (each item is here because the stock source fails to compile
# against libc++ 15; the failure is recorded in HYBRID-CLANG18.md):
#   1. deps/v8/src/base/vector.h        make_unique_for_overwrite is C++20 but missing
#   2. deps/uvwasi/src/uvwasi.c         seekdir/telldir hidden by _POSIX_C_SOURCE
#   3. src/util.h + src/util-inl.h      std::ranges::elements_view missing (unused overload)
#   4. src/node_builtins.h + .cc        std::ranges::keys_view missing
#   5. src/node_options-inl.h           std::views::values missing
#
# NOTE: src/node_v8_platform-inl.h's `std::views::split` patch is NOT needed on
# v24.22.3; that code was already rewritten upstream. The script only patches
# what it finds, so it stays safe on newer trees.
#
# ASCII only. Usage: bash fix-node-libcxx15.sh <node-source-dir>
set -euo pipefail

SRC="${1:?usage: $0 <node-source-dir>}"
if [ ! -f "${SRC}/src/node_builtins.cc" ]; then
  echo "ERROR: ${SRC} does not look like a Node source tree" >&2
  exit 1
fi

python3 - "${SRC}" <<'PY'
import sys
from pathlib import Path

root = Path(sys.argv[1])
changed = []
already = []

def patch(rel, old, new, label):
    path = root / rel
    text = path.read_text(encoding="utf-8")
    if new == "":
        # Deletion patches: "already applied" means the old block is gone.
        if old not in text:
            already.append(label)
            return
    else:
        if new in text:
            already.append(label)
            return
        if old not in text:
            raise SystemExit(f"ERROR: anchor not found for {label} in {rel}")
    path.write_text(text.replace(old, new, 1), encoding="utf-8")
    changed.append(label)

# 1. V8 OwnedVector::NewForOverwrite
patch(
    "deps/v8/src/base/vector.h",
    "    return OwnedVector<T>(std::make_unique_for_overwrite<T[]>(size), size);\n",
    "    return OwnedVector<T>(std::unique_ptr<T[]>(new T[size]), size);\n",
    "vector.h make_unique_for_overwrite",
)

# 2. uvwasi needs seekdir/telldir on musl/OHOS
uvwasi = root / "deps/uvwasi/src/uvwasi.c"
text = uvwasi.read_text(encoding="utf-8")
marker = "extern void seekdir(DIR *, long);"
if marker in text:
    already.append("uvwasi.c seekdir/telldir")
else:
    anchor = "# include <dirent.h>\n"
    if anchor not in text:
        raise SystemExit("ERROR: dirent include anchor not found in uvwasi.c")
    insert = anchor + (
        "# if defined(__MUSL__) || defined(__OHOS__)\n"
        "/* OHOS musl hides these behind _XOPEN_SOURCE, but the symbols exist. */\n"
        "extern void seekdir(DIR *, long);\n"
        "extern long telldir(DIR *);\n"
        "# endif\n"
    )
    uvwasi.write_text(text.replace(anchor, insert, 1), encoding="utf-8")
    changed.append("uvwasi.c seekdir/telldir")

# 2b. Node sources that use std::make_unique_for_overwrite<char[]> (missing in libc++ 15)
for rel, label in [
    ("src/encoding_binding.cc", "encoding_binding.cc make_unique_for_overwrite"),
    ("src/node_buffer.cc", "node_buffer.cc make_unique_for_overwrite"),
]:
    patch(
        rel,
        "std::make_unique_for_overwrite<char[]>(length)",
        "std::unique_ptr<char[]>(new char[length])",
        label,
    )

# 2c. std::views::split is missing from libc++ 15 (node_options.cc, tracing agent)
patch(
    "src/node_options.cc",
    """  using std::operator""sv;
  auto entries = std::views::split(inspect_publish_uid_string, ","sv);
  inspect_publish_uid.console = false;
  inspect_publish_uid.http = false;
  for (const auto& entry : entries) {
    std::string_view destination(entry.data(), entry.size());
""",
    """  using std::operator""sv;
  std::vector<std::string_view> entries;
  size_t start = 0;
  while (start <= inspect_publish_uid_string.size()) {
    size_t comma = inspect_publish_uid_string.find(',', start);
    if (comma == std::string::npos) {
      entries.emplace_back(inspect_publish_uid_string.data() + start,
                           inspect_publish_uid_string.size() - start);
      break;
    }
    entries.emplace_back(inspect_publish_uid_string.data() + start,
                         comma - start);
    start = comma + 1;
  }
  inspect_publish_uid.console = false;
  inspect_publish_uid.http = false;
  for (const auto& entry : entries) {
    std::string_view destination(entry.data(), entry.size());
""",
    "node_options.cc views::split",
)

patch(
    "src/tracing/agent_legacy.cc",
    """  using std::operator""sv;
  auto parts = std::views::split(categories, ","sv);

  std::set<std::string> categories_set;
  for (const auto& s : parts) {
    categories_set.emplace(std::string(s.data(), s.size()));
  }
""",
    """  using std::operator""sv;
  std::set<std::string> categories_set;
  size_t start = 0;
  while (start <= categories.size()) {
    size_t comma = categories.find(',', start);
    if (comma == std::string::npos) {
      categories_set.emplace(categories.data() + start, categories.size() - start);
      break;
    }
    categories_set.emplace(categories.data() + start, comma - start);
    start = comma + 1;
  }
""",
    "tracing agent_legacy.cc views::split",
)

# 3a. util.h declaration
patch(
    "src/util.h",
    """template <typename T, std::size_t U>
inline v8::MaybeLocal<v8::Value> ToV8Value(
    v8::Local<v8::Context> context,
    const std::ranges::elements_view<T, U>& vec,
    v8::Isolate* isolate = nullptr);

""",
    "",
    "util.h elements_view declaration",
)

# 3b. util-inl.h definition
patch(
    "src/util-inl.h",
    """template <typename T, std::size_t U>
v8::MaybeLocal<v8::Value> ToV8Value(v8::Local<v8::Context> context,
                                    const std::ranges::elements_view<T, U>& vec,
                                    v8::Isolate* isolate) {
  if (isolate == nullptr) isolate = context->GetIsolate();
  v8::EscapableHandleScope handle_scope(isolate);

  MaybeStackBuffer<v8::Local<v8::Value>, 128> arr(vec.size());
  arr.SetLength(vec.size());
  auto it = vec.begin();
  for (size_t i = 0; i < vec.size(); ++i) {
    if (!ToV8Value(context, *it, isolate).ToLocal(&arr[i]))
      return v8::MaybeLocal<v8::Value>();
    std::advance(it, 1);
  }

  return handle_scope.Escape(v8::Array::New(isolate, arr.out(), arr.length()));
}

""",
    "",
    "util-inl.h elements_view definition",
)

# 4a. BuiltinLoader::GetBuiltinIds declaration
patch(
    "src/node_builtins.h",
    """  [[nodiscard]] std::ranges::keys_view<
      std::ranges::ref_view<const BuiltinSourceMap>>
  GetBuiltinIds() const;
""",
    "  [[nodiscard]] std::vector<std::string> GetBuiltinIds() const;\n",
    "node_builtins.h keys_view",
)

# 4b. BuiltinLoader::GetBuiltinIds definition
patch(
    "src/node_builtins.cc",
    """std::ranges::keys_view<std::ranges::ref_view<const BuiltinSourceMap>>
BuiltinLoader::GetBuiltinIds() const {
  return std::views::keys(*source_.read());
}
""",
    """std::vector<std::string> BuiltinLoader::GetBuiltinIds() const {
  auto source = source_.read();
  std::vector<std::string> ids;
  ids.reserve(source->size());
  for (const auto& entry : *source) {
    ids.push_back(entry.first);
  }
  return ids;
}
""",
    "node_builtins.cc keys_view",
)

# 5. Option implications: replace the views::values for_each with a loop
patch(
    "src/node_options-inl.h",
    """      std::ranges::for_each(std::ranges::subrange(f, l) | std::views::values,
                            [&](const auto& value) {
                              if (value.type == kV8Option) {
                                v8_args->push_back(value.name);
                              } else {
                                *value.target_field->template Lookup<bool>(
                                    options) = value.target_value;
                              }
                            });
""",
    """      for (auto impl_it = f; impl_it != l; ++impl_it) {
        const auto& value = impl_it->second;
        if (value.type == kV8Option) {
          v8_args->push_back(value.name);
        } else {
          *value.target_field->template Lookup<bool>(options) =
              value.target_value;
        }
      }
""",
    "node_options-inl.h views::values",
)

print("libc++15 patches applied:", ", ".join(changed) if changed else "(none)")
print("libc++15 patches already present:", ", ".join(already) if already else "(none)")
PY
