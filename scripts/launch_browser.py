#!/usr/bin/env python3
"""Launch Chrome/Edge with the YouTube Halfway Thumbnails extension pre-loaded and open YouTube."""

from __future__ import annotations

import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PROFILE_DIR = ROOT / ".browser-profile"

CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def find_browser() -> str:
    for candidate in CANDIDATES:
        if pathlib.Path(candidate).exists():
            return candidate
    for name in ("chrome", "google-chrome", "msedge", "chromium"):
        found = shutil.which(name)
        if found:
            return found
    raise SystemExit("No Chromium-based browser found.")


def main() -> int:
    browser = find_browser()
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    url = sys.argv[1] if len(sys.argv) > 1 else "https://www.youtube.com/"

    print(f"Launching {browser} with extension loaded from:\n  {ROOT}")
    subprocess.Popen(
        [
            browser,
            f"--user-data-dir={PROFILE_DIR}",
            f"--load-extension={ROOT}",
            "--no-first-run",
            "--no-default-browser-check",
            url,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    print(f"Opened {url} with YouTube Halfway Thumbnails active!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
