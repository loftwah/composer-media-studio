#!/usr/bin/env python3
"""Build a local Apple silicon preview from the locked Studio checkout."""

import argparse
import hashlib
import json
import os
import platform
import plistlib
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

NATIVE = Path(__file__).resolve().parent
ROOT = NATIVE.parent
APP_NAME = "Rune Review"
BINARY_NAME = "media-studio-native"
APP_ICON = "MediaStudio.icns"
RUNE_SOURCE = "git+https://github.com/anomalyco/rune?"


def capture(*command, cwd=NATIVE):
    return subprocess.check_output(command, cwd=cwd, text=True).strip()


def revision():
    if capture("git", "status", "--porcelain", cwd=ROOT):
        raise ValueError("Commit or set aside local changes before packaging.")
    return capture("git", "rev-parse", "HEAD", cwd=ROOT)


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def license_files(root):
    return {
        path for path in root.iterdir()
        if path.is_file() and root in path.resolve().parents
        and path.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE"))
    }


def write_notices(resources, dependencies, rune_root):
    notices = resources / "Dependency Notices"
    notices.mkdir()
    lines = []
    for package in sorted(dependencies, key=lambda item: (item["name"], item["version"])):
        label = f'{package["name"]}-{package["version"]}'
        root = Path(package["manifest_path"]).parent.resolve()
        files = license_files(root)
        if package["license_file"]:
            declared = (root / package["license_file"]).resolve()
            if declared.is_file() and root in declared.parents:
                files.add(declared)
        if not files and (package["source"] or "").startswith(RUNE_SOURCE):
            files = license_files(rune_root)
        if files:
            destination = notices / label
            destination.mkdir()
            for path in sorted(files):
                shutil.copy2(path, destination / path.name)
        included = f"Dependency Notices/{label}" if files else "No separate notice found in the local source"
        lines.append(f'{label}: {package["license"] or "See the source notice"}. {included}.')
    (resources / "Dependency Notices.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")


def package(destination):
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise ValueError("This preview package requires an Apple silicon Mac.")
    commit = revision()
    rust = capture("rustc", "--version")
    pin = re.search(r'^channel = "([^"]+)"$', (NATIVE / "rust-toolchain.toml").read_text(), re.MULTILINE)[1]
    if rust.split()[1] != pin:
        raise ValueError(f"Use the pinned Rust {pin} toolchain before packaging.")

    info = json.loads(capture("cargo", "metadata", "--locked", "--format-version", "1",
                              "--filter-platform", "aarch64-apple-darwin"))
    application = next(item for item in info["packages"] if item["id"] == info["resolve"]["root"])
    rune = next(item for item in info["packages"] if item["name"] == "rune" and item["source"].startswith(RUNE_SOURCE))
    rune_root = Path(capture("git", "rev-parse", "--show-toplevel", cwd=Path(rune["manifest_path"]).parent))
    rune_revision = rune["source"].rsplit("#", 1)[1]
    if capture("git", "rev-parse", "HEAD", cwd=rune_root) != rune_revision:
        raise ValueError("The cached Rune source differs from the locked revision.")

    version = application["version"]
    output = destination / f"Rune-Review-{version}-macOS-arm64-{commit[:12]}.zip"
    if output.exists() or output.is_symlink():
        raise ValueError(f"Choose a different output folder. {output.name} already exists.")

    artifacts = capture("cargo", "build", "--locked", "--message-format=json-render-diagnostics")
    executable = next(
        Path(message["executable"]) for message in map(json.loads, artifacts.splitlines())
        if message.get("reason") == "compiler-artifact" and message.get("executable")
        and message["package_id"] == application["id"] and message["target"]["name"] == BINARY_NAME
    )
    if capture("/usr/bin/lipo", "-archs", str(executable)) != "arm64":
        raise ValueError("The compiled executable is not Apple silicon arm64.")

    with tempfile.TemporaryDirectory(prefix=".rune-review-", dir=destination) as scratch:
        scratch = Path(scratch)
        bundle = scratch / f"{APP_NAME}.app"
        contents = bundle / "Contents"
        executable_dir = contents / "MacOS"
        resources = contents / "Resources"
        executable_dir.mkdir(parents=True)
        resources.mkdir()
        binary = executable_dir / BINARY_NAME
        shutil.copy2(executable, binary)
        shutil.copy2(NATIVE / APP_ICON, resources / APP_ICON)
        with (contents / "Info.plist").open("wb") as handle:
            plistlib.dump({
                "CFBundleDevelopmentRegion": "en",
                "CFBundleDisplayName": APP_NAME,
                "CFBundleExecutable": BINARY_NAME,
                "CFBundleIconFile": APP_ICON,
                "CFBundleIdentifier": "com.loftwah.studio.rune-audio-review.local",
                "CFBundleInfoDictionaryVersion": "6.0",
                "CFBundleName": APP_NAME,
                "CFBundlePackageType": "APPL",
                "CFBundleShortVersionString": version,
                "CFBundleVersion": version,
                "NSHighResolutionCapable": True,
            }, handle)
        (resources / "SourceRevision.txt").write_text(commit + "\n", encoding="utf-8")
        write_notices(resources, (item for item in info["packages"] if item["id"] != application["id"]), rune_root)
        build = {
            "source": commit,
            "rune": rune_revision,
            "rust": rust,
            "version": version,
            "architecture": "arm64",
            "kind": "local-development-preview",
            "cargoLockSha256": checksum(NATIVE / "Cargo.lock"),
        }
        (resources / "Build.json").write_text(json.dumps(build, indent=2) + "\n", encoding="utf-8")
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(bundle)], check=True)
        subprocess.run(["/usr/bin/codesign", "--verify", "--strict", "--deep", str(bundle)], check=True)

        archive = scratch / output.name
        subprocess.run(["/usr/bin/ditto", "-c", "-k", "--keepParent", str(bundle), str(archive)], check=True)
        if revision() != commit:
            raise ValueError("The checkout changed during packaging. Repeat from the intended revision.")
        # Publish a finished ZIP atomically without replacing a parallel run's file.
        archive_sha256 = checksum(archive)
        executable_sha256 = checksum(binary)
        os.link(archive, output)

    return {**build, "archive": str(output), "sha256": archive_sha256, "executableSha256": executable_sha256}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_folder", type=Path, help="An existing local output folder")
    args = parser.parse_args()
    destination = args.output_folder.resolve()
    if not destination.is_dir():
        parser.error("Choose an existing output folder.")
    try:
        result = package(destination)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
