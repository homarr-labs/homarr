#!/usr/bin/env bash
set -euo pipefail

ref="cc099a7e3a728a04fc0c603a0dd3b5c1442bce7f"
skipped_skills=("mantine-data-grid")
root="$(git rev-parse --show-toplevel)"
skills_dir="$root/.agents/skills"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git -C "$work" init -q
git -C "$work" fetch -q --depth 1 https://github.com/mantinedev/skills.git "$ref"
git -C "$work" checkout -q FETCH_HEAD

find "$skills_dir" -mindepth 1 -maxdepth 1 -type d -name 'mantine-*' -exec rm -rf {} +

for skill in "$work"/skills/mantine-*/; do
  name="$(basename "$skill")"
  if [[ " ${skipped_skills[*]} " == *" $name "* ]]; then
    continue
  fi
  cp -R "$skill" "$skills_dir/$name"
  cp "$work/LICENSE" "$skills_dir/$name/LICENSE"
done

echo "Synced mantinedev/skills@$ref into .agents/skills"
