"""``omnigent integration slack --background``, ``status`` and ``stop`` on real processes.

A stand-in ``omnigent_slack`` package replaces the bot, so no Slack account is needed.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from omnigent.inner._proc import kill_tree, process_alive, spawn_kwargs
from tests._helpers.polling import poll_until
from tests.budgets import budget

pytestmark = pytest.mark.posix_only

_REPO_ROOT = Path(__file__).resolve().parents[2]


class _SlackCli:
    """Runs the real CLI against an isolated home whose Slack bot runs *bot_source*."""

    def __init__(self, root: Path, bot_source: str) -> None:
        package = root / "packages" / "omnigent_slack"
        package.mkdir(parents=True)
        (package / "__init__.py").touch()
        (package / "__main__.py").write_text(bot_source, encoding="utf-8")
        self.record_path = root / "data" / "integrations" / "slack.json"
        self._root = root
        self._env = {
            **os.environ,
            "HOME": str(root),
            "OMNIGENT_CONFIG_HOME": str(root),
            "OMNIGENT_DATA_DIR": str(root / "data"),
            "PYTHONPATH": f"{package.parent}{os.pathsep}{_REPO_ROOT}",
        }

    def run(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "-m", "omnigent", "integration", "slack", *args],
            env=self._env,
            cwd=self._root,
            capture_output=True,
            text=True,
            timeout=budget(60.0),
        )


def test_background_bot_that_exits_at_startup_is_reported(tmp_path: Path) -> None:
    cli = _SlackCli(tmp_path, "raise SystemExit('missing example token')\n")

    started = cli.run("--background")

    assert started.returncode != 0, started.stdout
    assert "exited immediately" in started.stderr
    assert "missing example token" in started.stderr
    assert "not running" in cli.run("status").stdout


def test_stop_ends_the_bot_but_never_a_process_that_reused_its_pid(tmp_path: Path) -> None:
    cli = _SlackCli(tmp_path, "import time\ntime.sleep(600)\n")
    started = cli.run("--background")
    assert started.returncode == 0, started.stdout + started.stderr
    record = json.loads(cli.record_path.read_text())
    try:
        assert f"running (pid {record['pid']}" in cli.run("status").stdout
        assert "Stopped" in cli.run("stop").stdout
        poll_until(lambda: not process_alive(record["pid"]), timeout_s=budget(10.0))
    finally:
        if process_alive(record["pid"]):
            os.kill(record["pid"], 9)

    # The bot died without `stop`, and its PID now belongs to something else.
    unrelated = subprocess.Popen(["sleep", "600"], **spawn_kwargs())
    try:
        cli.record_path.write_text(json.dumps({**record, "pid": unrelated.pid}))
        assert "not running" in cli.run("status").stdout
        cli.record_path.write_text(json.dumps({**record, "pid": unrelated.pid}))
        assert cli.run("stop").returncode == 0
        assert unrelated.poll() is None
    finally:
        kill_tree(unrelated)
        unrelated.wait(timeout=budget(10.0))
