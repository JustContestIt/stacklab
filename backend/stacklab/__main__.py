import argparse
import asyncio
import contextlib
import re

import aiohttp
import grpc
from aiohttp import web

from .monitor import Monitor, build_report, markdown, public
from .probes import Demo, Regtest
from .scenarios import SCENARIOS

MONITOR = web.AppKey("monitor", Monitor)


@web.middleware
async def local_only(request, handler):
    origin = request.headers.get("Origin")
    if origin and not re.fullmatch(
        r"http://(?:localhost|127\.0\.0\.1)(?::\d+)?", origin
    ):
        raise web.HTTPForbidden()
    if not re.fullmatch(r"(?:localhost|127\.0\.0\.1)(?::\d+)?", request.host):
        raise web.HTTPForbidden()
    try:
        response = (
            web.Response(status=204)
            if request.method == "OPTIONS"
            else await handler(request)
        )
    except web.HTTPException as e:
        response = e
    if origin and not response.prepared:
        response.headers.update(
            {
                "Access-Control-Allow-Origin": origin,
                "Vary": "Origin",
                "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type",
            }
        )
    if isinstance(response, web.HTTPException):
        raise response
    return response


def current(request):
    monitor = request.app[MONITOR]
    key = request.match_info["run"]
    if key not in monitor.runs:
        raise web.HTTPNotFound(text="Unknown run")
    return monitor.runs[key]


async def diagnostics(request):
    monitor = request.app[MONITOR]
    mode = "live-regtest" if monitor.source.mode == "regtest" else "demo"
    return web.json_response({**monitor.snapshot, "mode": mode})


async def topology(request):
    data = request.app[MONITOR].snapshot
    return web.json_response({k: data[k] for k in ("components", "links")})


async def scenarios(request):
    return web.json_response(
        [SCENARIOS[key] for key in request.app[MONITOR].source.scenarios]
    )


async def start(request):
    try:
        body = await request.json() if request.can_read_body else {}
    except ValueError:
        raise web.HTTPBadRequest(text="Invalid JSON")
    duration = body.get("durationSec", 30) if isinstance(body, dict) else None
    if type(duration) is not int or not 1 <= duration <= 300:
        raise web.HTTPBadRequest(text="durationSec must be an integer from 1 to 300")
    return web.json_response(
        await request.app[MONITOR].start(duration, request.match_info["scenario"])
    )


async def stop(request):
    monitor = request.app[MONITOR]
    async with monitor.lock:
        run = current(request)
        if monitor.active is run:
            await monitor.finish(stopped=True)
        return web.json_response({"runId": run["runId"], "status": run["status"]})


async def run_info(request):
    return web.json_response(public(current(request)))


async def requests(request):
    query = request.query
    try:
        limit = int(query.get("limit", "100"))
        if not 1 <= limit <= 1000:
            raise ValueError
    except ValueError:
        raise web.HTTPBadRequest(text="limit must be an integer from 1 to 1000")
    calls = []
    for call in request.app[MONITOR].requests:
        if any(query.get(k) and query[k] != call.get(k) for k in ("linkId", "runId")):
            continue
        if query.get("componentId") and query["componentId"] not in call[
            "linkId"
        ].split("->"):
            continue
        calls.append(call)
        if len(calls) == limit:
            break
    return web.json_response(calls[::-1])


async def report(request):
    fmt = request.query.get("format", "json")
    data = build_report(current(request), mode=request.app[MONITOR].source.mode)
    if fmt == "md":
        return web.Response(text=markdown(data), content_type="text/markdown")
    if fmt != "json":
        raise web.HTTPBadRequest(text="Use json or md")
    return web.json_response(data)


async def websocket(request):
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(request)
    monitor = request.app[MONITOR]
    queue = asyncio.Queue(maxsize=100)
    monitor.subscribers[queue] = ws

    async def send():
        while True:
            await ws.send_json(await queue.get())

    task = asyncio.create_task(send())
    try:
        async for _ in ws:
            pass
    finally:
        monitor.subscribers.pop(queue, None)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    return ws


def create_app(mode="demo", *, allow_mining=False):
    app = web.Application(middlewares=[local_only], client_max_size=4096)

    async def lifecycle(app):
        async with contextlib.AsyncExitStack() as stack:
            if mode == "regtest":
                session = await stack.enter_async_context(
                    aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=2))
                )
                channel = await stack.enter_async_context(
                    grpc.aio.insecure_channel(Regtest.endpoints["zaino"])
                )
                source = Regtest(session, channel, allow_mining=allow_mining)
            else:
                source = Demo()
            monitor = app[MONITOR] = Monitor(source)
            await monitor.check()
            task = asyncio.create_task(monitor.poll())
            try:
                yield
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
                await monitor.close()

    async def shutdown(app):
        sockets = list(app[MONITOR].subscribers.values())
        await asyncio.gather(*(ws.close(code=1001) for ws in sockets))

    app.on_shutdown.append(shutdown)
    app.cleanup_ctx.append(lifecycle)
    app.add_routes(
        [
            web.get("/api/topology", topology),
            web.get("/api/diagnostics", diagnostics),
            web.get("/api/scenarios", scenarios),
            web.post("/api/scenarios/{scenario}/run", start),
            web.get("/api/runs/{run}", run_info),
            web.post("/api/runs/{run}/stop", stop),
            web.get("/api/requests", requests),
            web.get("/api/runs/{run}/report", report),
            web.get("/ws", websocket),
        ]
    )
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["demo", "regtest"], default="demo")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument(
        "--allow-regtest-mining",
        action="store_true",
        help="Enable the stall experiment on the disposable regtest chain",
    )
    args = parser.parse_args()
    if args.allow_regtest_mining and args.mode != "regtest":
        parser.error("--allow-regtest-mining requires --mode regtest")
    print(f"StackLab mode: {args.mode}")
    web.run_app(
        create_app(args.mode, allow_mining=args.allow_regtest_mining),
        host="127.0.0.1",
        port=args.port,
    )
