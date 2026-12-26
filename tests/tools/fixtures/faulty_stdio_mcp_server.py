"""Stdio MCP server whose startup faults are driven by files in a state directory.

Usage:

    python tests/tools/fixtures/faulty_stdio_mcp_server.py STATE_DIR

Every start creates ``STATE_DIR/pid-<pid>``. While ``STATE_DIR/hang`` exists the
process never answers the handshake; while ``STATE_DIR/down`` exists it exits.
"""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path

from mcp.server.fastmcp import FastMCP

mcp = FastMCP("faulty-test")


@mcp.tool()
def server_pid() -> str:
    """Return the pid of the process that served the call."""
    return str(os.getpid())


if __name__ == "__main__":
    state_dir = Path(sys.argv[1])
    (state_dir / f"pid-{os.getpid()}").touch()
    if (state_dir / "down").exists():
        sys.exit(1)
    while (state_dir / "hang").exists():
        time.sleep(0.05)
    mcp.run()
