import json
import os
import re
import shutil
import subprocess
from pathlib import Path


LOCALES = Path("packages/translation/src/lang")
SOURCE = LOCALES / "en.json"
STAGING = Path(".crowdin-reviewed")


def git(*arguments):
    return subprocess.check_output(["git", *arguments], text=True)


def catalog(commit, file):
    return json.loads(git("show", f"{commit}:{file.as_posix()}"))


def reviewed_messages(before, after, current, previous_source, current_source):
    changes = {}
    for key, value in after.items():
        if isinstance(value, dict):
            nested = [entry.get(key, {}) for entry in (before, current, previous_source, current_source)]
            if not all(isinstance(entry, dict) for entry in nested):
                continue
            child = reviewed_messages(nested[0], value, nested[1], nested[2], nested[3])
            if child:
                changes[key] = child
        elif (
            isinstance(value, str)
            and value.strip()
            and value != before.get(key)
            and value == current.get(key)
            and isinstance(current_source.get(key), str)
            and previous_source.get(key) == current_source[key]
        ):
            changes[key] = value
    return changes


def main():
    commit = os.environ.get("REVIEWED_COMMIT", "")
    if not commit:
        return
    if not re.fullmatch(r"[0-9a-f]{40}", commit) or commit not in git("rev-list", "--first-parent", "HEAD").splitlines():
        raise SystemExit("Reviewed commit must be a full SHA on the dev branch's first-parent history.")
    if git("show", "-s", "--format=%s", commit).startswith("chore(lang): updated translations from crowdin"):
        raise SystemExit("Crowdin exports cannot be imported as reviewed translations.")

    parent = f"{commit}^"
    files = git("diff", "--name-only", "--diff-filter=AM", parent, commit, "--", str(LOCALES)).splitlines()
    locale_files = [Path(file) for file in files if Path(file).parent == LOCALES and Path(file).suffix == ".json"]
    current_source = json.loads(SOURCE.read_text())
    previous_source = catalog(commit, SOURCE)
    staged = False
    for file in locale_files:
        if file == SOURCE or not file.is_file():
            continue
        history = git("ls-tree", parent, "--", str(file))
        before = catalog(parent, file) if history else {}
        after = catalog(commit, file)
        current = json.loads(file.read_text())
        changes = reviewed_messages(before, after, current, previous_source, current_source)
        if not changes:
            continue
        staged_file = STAGING / file
        staged_file.parent.mkdir(parents=True, exist_ok=True)
        staged_file.write_text(json.dumps(changes, ensure_ascii=False, indent=2) + "\n")
        print(f"Staged reviewed changes for {file.name}")
        staged = True

    if staged:
        shutil.copyfile(SOURCE, STAGING / SOURCE)
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            output.write("staged=true\n")


if __name__ == "__main__":
    main()
