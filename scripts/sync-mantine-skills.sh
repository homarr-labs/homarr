#!/usr/bin/env bash
set -euo pipefail

ref="cc099a7e3a728a04fc0c603a0dd3b5c1442bce7f"
root="$(git rev-parse --show-toplevel)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git -C "$work" init -q
git -C "$work" fetch -q --depth 1 https://github.com/mantinedev/skills.git "$ref"
git -C "$work" checkout -q FETCH_HEAD

for skill in "$work"/skills/*/; do
  name="$(basename "$skill")"
  rm -rf "$root/.agents/skills/$name"
  cp -R "$skill" "$root/.agents/skills/$name"
  cp "$work/LICENSE" "$root/.agents/skills/$name/LICENSE"
done

echo "Synced mantinedev/skills@$ref into .agents/skills"
