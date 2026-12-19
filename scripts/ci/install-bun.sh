#!/usr/bin/env bash
# Install the exact Bun version pinned in .bun-version from its npm platform
# tarball. No package manager (npm/yarn/pnpm) is involved.
set -euo pipefail

version="$(tr -d '\r\n' < .bun-version)"
dest="$HOME/.bun/bin"
marker="$HOME/.bun/installed"

mkdir -p "$dest"

if [ -x "$dest/bun" ] && [ "$(cat "$marker" 2>/dev/null || true)" = "$version" ]; then
  echo "$dest" >> "$GITHUB_PATH"
  "$dest/bun" --revision
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

url="https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-${version}.tgz"
curl -fsSL "$url" -o "$tmp/bun.tgz"
tar -xzf "$tmp/bun.tgz" -C "$tmp"
install -m 0755 "$tmp/package/bin/bun" "$dest/bun"
printf '%s\n' "$version" > "$marker"
echo "$dest" >> "$GITHUB_PATH"
"$dest/bun" --revision
