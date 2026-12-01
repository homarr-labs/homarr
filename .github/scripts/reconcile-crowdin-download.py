import json
import subprocess
from pathlib import Path


LOCALES = Path("packages/translation/src/lang")
SOURCE = LOCALES / "en.json"
CROWDIN_EXPORT = "chore(lang): updated translations from crowdin"
# Last dev snapshot verified to match an export before direct GitHub translations were resumed.
BASELINE = "1f884a749263c1d8f75b8765e8a49d72e671b1e7"


def git(*arguments):
    return subprocess.check_output(["git", *arguments], text=True)


def messages(catalog, path=()):
    for key, value in catalog.items():
        nested = (*path, key)
        if isinstance(value, dict):
            yield from messages(value, nested)
        elif isinstance(value, str):
            yield nested, value


def read_at(revision, file):
    if not git("ls-tree", revision, "--", str(file)):
        return {}
    return dict(messages(json.loads(git("show", f"{revision}:{file.as_posix()}"))))


def reviewed_changes(file):
    commits = git(
        "log", "--first-parent", "--reverse", "--format=%H", "--fixed-strings",
        "--invert-grep", f"--grep={CROWDIN_EXPORT}", f"{BASELINE}..HEAD", "--", str(file),
    ).splitlines()
    reviewed = {}
    for commit in commits:
        before = read_at(f"{commit}^", file)
        after = read_at(commit, file)
        source = read_at(commit, SOURCE)
        for key in before.keys() | after.keys():
            previous = before.get(key, "")
            translated = after.get(key, "")
            if translated == previous:
                continue
            if key not in source or not translated.strip():
                reviewed.pop(key, None)
                continue
            superseded = {previous}
            earlier = reviewed.get(key)
            if earlier and earlier[:2] == (source[key], previous):
                superseded |= earlier[2]
            reviewed[key] = (source[key], translated, superseded)
    return reviewed


def restore(catalog, path, value):
    for part in path[:-1]:
        if not isinstance(catalog.get(part), dict):
            catalog[part] = {}
        catalog = catalog[part]
    catalog[path[-1]] = value


def preserve(file, source):
    catalog = json.loads(file.read_text(encoding="utf-8"))
    downloaded = dict(messages(catalog))
    current = read_at("HEAD", file)
    restored = 0
    for key, (original, reviewed, superseded) in reviewed_changes(file).items():
        incoming = downloaded.get(key, "")
        if original != source.get(key) or reviewed != current.get(key) or incoming == reviewed:
            continue
        if not incoming.strip() or incoming == original or incoming in superseded:
            restore(catalog, key, reviewed)
            restored += 1
    if restored:
        file.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Preserved {restored} reviewed GitHub translations in {file.name}")


def main():
    source = read_at("HEAD", SOURCE)
    for path in git("diff", "--name-only", "HEAD", "--", str(LOCALES)).splitlines():
        file = Path(path)
        if file != SOURCE and file.parent == LOCALES and file.suffix == ".json" and file.is_file():
            preserve(file, source)


if __name__ == "__main__":
    main()
