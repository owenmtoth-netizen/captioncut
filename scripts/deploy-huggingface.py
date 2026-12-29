#!/usr/bin/env python3
"""Deploy the CaptionCut YouTube server to a free Hugging Face Space.

Usage:
    HF_TOKEN=hf_... python3 scripts/deploy-huggingface.py

The token needs the "Write" role (or a fine-grained token with repository
write access). The script:
  1. creates the public Docker Space <user>/captioncut (or HF_SPACE_NAME),
  2. uploads the files the Dockerfile needs (no node_modules, dist, vendor),
  3. copies YT_COOKIES from this environment to the Space secret list,
  4. waits for the build and checks /api/health,
  5. prints the Space URL to put in VITE_YOUTUBE_API_BASE.

The token is only read from the environment. It is never written to a file.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPACE_NAME = os.environ.get("HF_SPACE_NAME", "captioncut").strip() or "captioncut"

# Things the Docker build makes itself, or that must not go to the Space.
IGNORE = [
    "**/node_modules/**",
    "**/dist/**",
    ".git",
    "**/.git/**",
    "**/__pycache__/**",
    "*.pyc",
    "test-artifacts/**",
    "test-assets/**",
    "server/bin/**",
    "public/vendor/**",
    ".github/**",
    "README.md",
    "*.log",
    "**/.DS_Store",
]

FINAL_STAGES = {"RUNNING", "PAUSED", "STOPPED", "BUILD_ERROR", "RUNTIME_ERROR", "CONFIG_ERROR"}


def load_token() -> str:
    token = (os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or "").strip()
    if not token:
        sys.exit(
            "HF_TOKEN is not set. Create a free Hugging Face account at "
            "https://huggingface.co/join, make a Write token at "
            "https://huggingface.co/settings/tokens, and save it as HF_TOKEN."
        )
    return token


def check_health(url: str, tries: int = 20) -> bool:
    for _ in range(tries):
        try:
            with urllib.request.urlopen(url + "/api/health", timeout=30) as response:
                body = response.read(300).decode("utf-8", "replace")
                print("Health:", response.status, body)
                return response.status == 200
        except Exception as exc:  # noqa: BLE001 - keep polling while the proxy warms up
            print("Waiting for health:", exc)
            time.sleep(6)
    return False


def main() -> int:
    try:
        from huggingface_hub import HfApi
    except ImportError:
        sys.exit("The huggingface_hub package is missing. Run: pip install huggingface_hub")

    token = load_token()
    api = HfApi(token=token)

    try:
        user = api.whoami()["name"]
    except Exception as exc:  # noqa: BLE001
        sys.exit(f"Could not sign in to Hugging Face with HF_TOKEN: {exc}")

    repo_id = f"{user}/{SPACE_NAME}"
    print(f"Hugging Face user: {user}")
    print(f"Space: {repo_id} (public, free cpu-basic Docker Space)")

    api.create_repo(
        repo_id=repo_id,
        repo_type="space",
        space_sdk="docker",
        space_hardware="cpu-basic",
        private=False,
        exist_ok=True,
    )

    print("Uploading server files ...")
    api.upload_folder(
        repo_id=repo_id,
        repo_type="space",
        folder_path=str(ROOT),
        ignore_patterns=IGNORE,
        commit_message="Deploy CaptionCut YouTube server",
    )
    api.upload_file(
        path_or_fileobj=str(ROOT / "deploy/huggingface/README.md"),
        path_in_repo="README.md",
        repo_id=repo_id,
        repo_type="space",
        commit_message="Add Space card",
    )

    cookies = (os.environ.get("YT_COOKIES") or os.environ.get("YTCOOKIES1") or "").strip()
    if cookies:
        api.add_space_secret(repo_id, "YT_COOKIES", cookies)
        print(f"Set Space secret YT_COOKIES ({len(cookies)} characters).")
    else:
        print("YT_COOKIES is not set. Add it in the Space settings if YouTube asks for a sign-in check.")

    print("Building the Space (first Docker build takes a few minutes) ...")
    stage_seen = None
    stage = "BUILDING"
    deadline = time.time() + 15 * 60
    while time.time() < deadline:
        runtime = api.get_space_runtime(repo_id)
        stage = str(runtime.stage).split(".")[-1].upper()
        if stage != stage_seen:
            print("Space stage:", stage)
            stage_seen = stage
        if stage in FINAL_STAGES:
            break
        time.sleep(10)

    info = api.space_info(repo_id)
    subdomain = getattr(info, "subdomain", None) or f"{user}-{SPACE_NAME}".lower().replace("_", "-")
    url = f"https://{subdomain}.hf.space"
    print("Space URL:", url)
    print("Space page: https://huggingface.co/spaces/" + repo_id)

    if stage in ("BUILD_ERROR", "RUNTIME_ERROR", "CONFIG_ERROR", "STOPPED"):
        print("The Space did not start. Open the Space page and read the build logs.")
        return 1
    if not check_health(url):
        print("The Space is not answering /api/health yet. Open the Space page and check the logs.")
        return 1

    print("Done. Set this GitHub repository variable so the Pages build uses it:")
    print(f"  YOUTUBE_API_BASE={url}")
    print(json.dumps({"url": url, "repo_id": repo_id, "stage": stage}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
