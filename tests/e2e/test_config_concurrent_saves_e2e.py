"""CLI config saves must not lose or corrupt settings another process is saving.

A runner persists GitHub account choices to the same ``config.yaml`` that
``omnigent config set`` rewrites, so the two processes can save at once.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import yaml

from tests._helpers.live_server import terminate_process
from tests._helpers.polling import poll_until
from tests.budgets import budget

_REPO_ROOT = Path(__file__).resolve().parents[2]

# Saves accounts the way the runner does until the stop file appears.
_ACCOUNT_WRITER = """
import sys
from pathlib import Path
from omnigent.config import set_github_account_preference

stop, count = Path(sys.argv[1]), 0
while not stop.exists():
    set_github_account_preference(f"/repo/{count % 40}", f"user-{count % 40}")
    count += 1
    if count == 40:
        print("ready", flush=True)
"""


def test_config_set_and_runner_saves_keep_each_others_settings(tmp_path: Path) -> None:
    config = tmp_path / "config.yaml"
    providers = {
        f"p{index}": {"kind": "gateway", "base_url": f"https://p{index}.example.com"}
        for index in range(8)
    }
    config.write_text(yaml.safe_dump({"providers": providers}), encoding="utf-8")
    env = {
        **os.environ,
        "HOME": str(tmp_path),
        "OMNIGENT_CONFIG_HOME": str(tmp_path),
        "OMNIGENT_DATA_DIR": str(tmp_path / "data"),
        "PYTHONPATH": str(_REPO_ROOT),
    }
    stop = tmp_path / "stop"
    ready = tmp_path / "ready"
    settings = {
        "model": "example-model",
        "opencode_model": "example/model",
        "auto_open_conversation": "true",
        "server": "https://server.example.com",
    }
    with ready.open("wb") as output:
        writer = subprocess.Popen(
            [sys.executable, "-c", _ACCOUNT_WRITER, str(stop)],
            env=env,
            cwd=tmp_path,
            stdout=output,
        )
    try:
        poll_until(lambda: b"ready" in ready.read_bytes(), timeout_s=budget(30.0))
        for key, value in settings.items():
            saved = subprocess.run(
                [sys.executable, "-m", "omnigent", "config", "set", "--global", f"{key}={value}"],
                env=env,
                cwd=tmp_path,
                capture_output=True,
                text=True,
                timeout=budget(60.0),
            )
            assert saved.returncode == 0, saved.stdout + saved.stderr
        stop.touch()
        assert writer.wait(timeout=budget(30.0)) == 0
    finally:
        terminate_process(writer)

    final = yaml.safe_load(config.read_text(encoding="utf-8"))
    assert final["providers"] == providers
    assert len(final["github"]["accounts"]) == 40
    assert {key: final.get(key) for key in settings} == {
        **settings,
        "auto_open_conversation": True,
    }
