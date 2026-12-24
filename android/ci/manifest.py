"""Writes the list the app reads to find out about a new version.

    python3 android/ci/manifest.py VERSION CODE FOLDER > android.json
"""
import hashlib, json, sys
from pathlib import Path


def manifest(version, code, folder, notes=None):
    if notes is None:
        notes = (Path(__file__).parents[2] / "docs/whats-new.txt").read_text().strip()
    files = {}
    for name in ["octavo.apk", "octavo-universal.apk"]:
        data = (Path(folder) / name).read_bytes()
        files[name] = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    return json.dumps({"version": version, "code": code, "minSdk": 28, "notes": notes, "files": files}, indent=2)


if __name__ == "__main__":
    print(manifest(sys.argv[1], int(sys.argv[2]), sys.argv[3]))
