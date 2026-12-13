"""Build the runtime ZIP from Git or explicitly test unpublished worktree files."""
import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
source = parser.add_mutually_exclusive_group()
source.add_argument("--commit", default="HEAD")
source.add_argument("--worktree", action="store_true")
panel = parser.add_mutually_exclusive_group()
panel.add_argument("--update-panel", action="store_true", help="refresh the Panel download")
panel.add_argument("--check-panel", action="store_true", help="fail on a stale Panel download")
args = parser.parse_args()
repo = Path(__file__).resolve().parents[2]
prefix = "adapters/antigravity/"

def git(*params):
    return subprocess.check_output(["git", *params], cwd=repo)

commit = None if args.worktree else git("rev-parse", "--verify", args.commit + "^{commit}").decode().strip()
root = repo / prefix
files = {"plugin.json", "hooks.json", "mcp_config.json", "README_CN.md", "logo.svg"}
if args.worktree:
    files.update("src/" + p.name for p in (root / "src").glob("*.mjs"))
    files.add("README.md")
else:
    tree = git("ls-tree", "-r", "--name-only", commit, "--", prefix).decode().splitlines()
    files.update(p.removeprefix(prefix) for p in tree if p.startswith(prefix + "src/") and p.endswith(".mjs"))
    if prefix + "README.md" in tree:
        files.add("README.md")

def content(rel):
    if commit:
        return git("show", f"{commit}:{prefix}{rel}")
    return (root / rel).read_bytes().replace(b"\r\n", b"\n")

buffer = BytesIO()
with ZipFile(buffer, "w") as archive:
    for rel in sorted(files):
        payload = content(rel)
        if rel == "plugin.json":
            version = json.loads(payload)["version"]
        info = ZipInfo(rel)
        # Use the same Unix-style header on all three build hosts.
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        archive.writestr(info, payload, ZIP_DEFLATED)
data = buffer.getvalue()
digest = hashlib.sha256(data).hexdigest()
label = commit[:12] if commit else "worktree-" + digest[:12]
args.output.mkdir(parents=True, exist_ok=True)
path = args.output / f"tdam-{version}-{label}.zip"
path.write_bytes(data)
download = repo / "MemoryPanel/web/public/downloads" / f"tdam-{version}.zip"
if args.update_panel:
    download.parent.mkdir(parents=True, exist_ok=True)
    download.write_bytes(data)
if args.check_panel and (not download.is_file() or data != download.read_bytes()):
    raise SystemExit("Stale Panel ZIP. Rebuild with --worktree --update-panel before shipping.")
print(json.dumps({"file": str(path.resolve()), "commit": commit, "version": version, "sha256": digest}))
