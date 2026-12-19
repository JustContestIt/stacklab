"""Run one scenario against the local API and write its report to stdout."""

import argparse
import asyncio
import contextlib
import sys

import aiohttp

from .scenarios import SCENARIOS


async def execute(args):
    base = f"http://127.0.0.1:{args.port}/api"
    async with aiohttp.ClientSession(
        timeout=aiohttp.ClientTimeout(total=15)
    ) as session:
        async with session.post(
            f"{base}/scenarios/{args.scenario}/run",
            json={"durationSec": args.duration},
            allow_redirects=False,
        ) as response:
            if response.status == 404:
                raise RuntimeError(
                    "Scenario unavailable on this backend. Check its mode."
                )
            if response.status == 409:
                raise RuntimeError(
                    "Another run is active or the baseline is unhealthy. Check /api/diagnostics."
                )
            response.raise_for_status()
            run_id = (await response.json())["runId"]

        url = f"{base}/runs/{run_id}"
        deadline = asyncio.get_running_loop().time() + args.duration + 30
        try:
            while True:
                async with session.get(
                    url, allow_redirects=False, raise_for_status=True
                ) as response:
                    status = (await response.json())["status"]
                if status != "running":
                    break
                if asyncio.get_running_loop().time() >= deadline:
                    raise TimeoutError("Timed out waiting for scenario completion")
                await asyncio.sleep(0.25)
        except (Exception, asyncio.CancelledError):
            # Only stop the run started by this invocation.
            with contextlib.suppress(aiohttp.ClientError, asyncio.TimeoutError):
                async with session.post(url + "/stop", allow_redirects=False):
                    pass
            raise
        async with session.get(
            url + "/report",
            params={"format": args.format},
            allow_redirects=False,
            raise_for_status=True,
        ) as response:
            print((await response.text()).rstrip())
        return 0 if status == "passed" else 1


def main():
    parser = argparse.ArgumentParser(prog="stacklab")
    run = parser.add_subparsers(required=True).add_parser(
        "run", help="Run a local scenario and print the report"
    )
    run.add_argument("scenario", choices=sorted(SCENARIOS))
    run.add_argument("--duration", type=int, default=30, metavar="SECONDS")
    run.add_argument("--port", type=int, default=8080)
    run.add_argument("--format", choices=("md", "json"), default="json")
    args = parser.parse_args()
    if not (1 <= args.duration <= 300 and 1 <= args.port <= 65535):
        parser.error("Use duration 1–300 and port 1–65535")
    try:
        return asyncio.run(execute(args))
    except KeyboardInterrupt:
        return 130
    except (
        RuntimeError,
        ValueError,
        KeyError,
        aiohttp.ClientError,
        asyncio.TimeoutError,
        TimeoutError,
    ) as exc:
        print(f"stacklab: {exc or 'API timeout'}", file=sys.stderr)
        return 2
