"""Ending a one-shot ``omnigent run -p`` early stops its agent and reports failure."""

from __future__ import annotations

import contextlib
import json
import signal
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest

from tests._helpers.polling import poll_until
from tests.e2e.conftest import configure_mock_llm, get_mock_requests, reset_mock_llm
from tests.e2e.test_run_mcp_url_env_expansion_e2e import (
    _SESSION_LINE_RE,
    _local_omnigent,
    _run_env,
)

pytestmark = [pytest.mark.posix_only, pytest.mark.timeout(180, method="signal")]

_START_TIMEOUT_S = 90.0
_STOP_TIMEOUT_S = 40.0


class _BlockedRun:
    """A real ``omnigent run -p`` whose model call is held open by the mock."""

    def __init__(self, process: subprocess.Popen[str], stderr_path: Path, mock_url: str) -> None:
        self.process = process
        self._stderr_path = stderr_path
        self._mock_url = mock_url
        poll_until(self._model_call_is_held, timeout_s=_START_TIMEOUT_S)
        announced = _SESSION_LINE_RE.search(self.stderr)
        assert announced is not None, self.stderr
        self._session_url = f"{announced['base']}/v1/sessions/{announced['sid']}"

    @property
    def stderr(self) -> str:
        return self._stderr_path.read_text()

    def _model_call_is_held(self) -> bool:
        assert self.process.poll() is None, self.stderr
        held = httpx.get(f"{self._mock_url}/gate/pending", timeout=5.0).json()["pending"]
        return bool(held) and _SESSION_LINE_RE.search(self.stderr) is not None

    def stop_session(self) -> None:
        httpx.post(
            f"{self._session_url}/events", json={"type": "stop_session"}, timeout=30.0
        ).raise_for_status()

    def runner_is_offline(self) -> bool:
        return not httpx.get(self._session_url, timeout=10.0).json()["runner_online"]


@pytest.fixture
def blocked_run(tmp_path: Path, mock_llm_server_url: str) -> Iterator[_BlockedRun]:
    reset_mock_llm(mock_llm_server_url)
    configure_mock_llm(
        mock_llm_server_url, [{"text": "LATE REPLY", "block": True}], match="hold this turn"
    )
    agent_path = tmp_path / "agent.yaml"
    agent_path.write_text(
        json.dumps(
            {
                "name": "one-shot",
                "prompt": "Reply briefly.",
                "executor": {
                    "harness": "openai-agents",
                    "model": "mock-one-shot",
                    "auth": {
                        "type": "api_key",
                        "api_key": "mock-key",
                        "base_url": f"{mock_llm_server_url}/v1",
                    },
                },
            }
        )
    )
    env = _run_env(tmp_path / "home", mock_llm_server_url, mcp_base_url=None)
    env["DO_NOT_TRACK"] = "1"
    stderr_path = tmp_path / "stderr.log"
    with _local_omnigent(env, tmp_path), stderr_path.open("w") as stderr:
        process = subprocess.Popen(
            [sys.executable, "-m", "omnigent", "run", str(agent_path), "-p", "hold this turn"],
            stdout=subprocess.PIPE,
            stderr=stderr,
            text=True,
            env=env,
            cwd=tmp_path,
        )
        try:
            yield _BlockedRun(process, stderr_path, mock_llm_server_url)
        finally:
            with contextlib.suppress(OSError):
                process.kill()
            process.communicate(timeout=10)
            reset_mock_llm(mock_llm_server_url)


def test_stopping_the_session_fails_the_run(blocked_run: _BlockedRun) -> None:
    blocked_run.stop_session()

    stdout, _ = blocked_run.process.communicate(timeout=_STOP_TIMEOUT_S)
    assert blocked_run.process.returncode == 1, blocked_run.stderr
    assert "stopped before finishing" in blocked_run.stderr
    assert stdout.strip() == ""


def test_sigterm_stops_the_agent(blocked_run: _BlockedRun, mock_llm_server_url: str) -> None:
    """``timeout`` and process managers send SIGTERM; the agent must not work on."""
    blocked_run.process.send_signal(signal.SIGTERM)

    blocked_run.process.communicate(timeout=_STOP_TIMEOUT_S)
    assert blocked_run.process.returncode == 128 + signal.SIGTERM, blocked_run.stderr
    poll_until(blocked_run.runner_is_offline, timeout_s=_STOP_TIMEOUT_S)
    assert len(get_mock_requests(mock_llm_server_url)) == 1
