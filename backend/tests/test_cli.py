import asyncio
import json
import sys
from pathlib import Path

from aiohttp.test_utils import TestServer

from stacklab.__main__ import create_app


async def invoke(port, *args):
    process = await asyncio.create_subprocess_exec(
        str(Path(sys.executable).with_name("stacklab")),
        "run",
        "zaino-zebra-cut",
        "--port",
        str(port),
        "--duration",
        "1",
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await asyncio.wait_for(process.communicate(), 10)
    return process.returncode, stdout.decode(), stderr.decode()


async def test_installed_cli_and_report():
    async with TestServer(create_app()) as server:
        code, output, error = await invoke(server.port)
        assert code == 0, error
        result = json.loads(output)
        assert result["run"]["status"] == "passed"
        assert result["run"]["timeToDetectSec"] == result["timeToDetectMs"] / 1000
        assert result["failingRequests"] == result["failures"]
        assert (
            result["reproduce"]["command"]
            == "stacklab run zaino-zebra-cut --duration 1"
        )
        code, output, error = await invoke(server.port, "--format", "md")
        assert code == 0, error
        assert result["reproduce"]["command"] in output


async def test_invalid_duration():
    code, output, error = await invoke(8080, "--duration", "0")
    assert code == 2 and not output and "duration" in error
