import asyncio
import logging
from collections import deque
from uuid import uuid4

import aiohttp
from aiohttp import web

from .probes import CUT, diagnose, now

SCENARIO = {
    "id": "zaino-zebra-cut",
    "name": "Zaino loses link to Zebra",
    "description": "Interrupt the Zaino to Zebra connection, then restore it.",
    "targets": [CUT],
}


def record(run, event, detail):
    run["timeline"].append({"at": now(), "event": event, "detail": detail})


class Monitor:
    def __init__(self, source):
        self.source = source
        self.lock = asyncio.Lock()
        self.runs = {}
        self.requests = deque(maxlen=1000)
        self.subscribers = {}
        self.active = None
        self.snapshot = {}
        self.deadline = 0
        self.restore_pending = False

    def publish(self, kind, data):
        for queue in self.subscribers:
            if queue.full():
                queue.get_nowait()
            queue.put_nowait({"type": kind, "data": data})

    async def check(self):
        calls = await self.source.sample()
        old = self.snapshot.get("findings", [])
        self.snapshot = diagnose(self.source, calls)
        for call in calls:
            if self.active:
                call["runId"] = self.active["runId"]
                if call["error"] and len(self.active["failures"]) < 10:
                    self.active["failures"].append(call)
            self.requests.appendleft(call)
            self.publish("request.captured", call)
        for key, kind in [
            ("components", "component.updated"),
            ("links", "link.updated"),
        ]:
            for item in self.snapshot[key]:
                self.publish(kind, item)
        for finding in self.snapshot["findings"]:
            if finding not in old:
                self.publish("finding.added", finding)
            if self.active and finding not in self.active["findings"]:
                self.active["findings"].append(finding)

    async def set_cut(self, cut):
        try:
            await self.source.set_cut(cut)
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
            return False
        self.restore_pending = cut
        return True

    async def start(self, duration):
        async with self.lock:
            if self.active or self.restore_pending:
                raise web.HTTPConflict(
                    text="Wait for the current run to restore the proxy"
                )
            await self.check()
            if any(c["health"] != "healthy" for c in self.snapshot["components"]):
                raise web.HTTPConflict(text="A healthy regtest baseline is required")
            # Even a lost control response may have applied the change.
            self.restore_pending = True
            if not await self.set_cut(True):
                await self.set_cut(False)
                raise web.HTTPBadGateway(text="Cannot confirm proxy state")
            self.deadline = asyncio.get_running_loop().time() + duration
            key = "run_" + uuid4().hex
            run = {
                "runId": key,
                "scenarioId": SCENARIO["id"],
                "startedAt": now(),
                "status": "running",
                "timeline": [],
                "findings": [],
                "failures": [],
                "environment": self.snapshot["components"],
            }
            if len(self.runs) >= 50:
                del self.runs[next(iter(self.runs))]
            self.active = self.runs[key] = run
            record(run, "fault_injected", f"Cut {CUT} for {duration}s")
            await self.check()
            self.publish("run.updated", public(run))
            return {"runId": key, "status": run["status"]}

    async def finish(self, stopped=False):
        run = self.active
        restored = await self.set_cut(False)
        record(
            run,
            "fault_removed" if restored else "restore_failed",
            "Proxy enabled" if restored else "Could not confirm recovery. Retrying.",
        )
        await self.check()
        observed = any(f.get("linkId") == CUT for f in run["findings"])
        recovered = all(c["health"] == "healthy" for c in self.snapshot["components"])
        status = "failed"
        if restored:
            if stopped:
                status = "stopped"
            elif observed and recovered:
                status = "passed"
        run.update(status=status, finishedAt=now())
        record(run, "finished", status)
        self.active = None
        self.publish("run.updated", public(run))

    async def poll(self):
        while True:
            async with self.lock:
                if self.active and asyncio.get_running_loop().time() >= self.deadline:
                    await self.finish()
                else:
                    if self.restore_pending and not self.active:
                        await self.set_cut(False)
                    await self.check()
            await asyncio.sleep(1)

    async def close(self):
        if self.restore_pending and not await self.set_cut(False):
            logging.getLogger(__name__).error(
                "Restore failed. Enable stacklab-zebra in Toxiproxy manually."
            )


def public(run):
    return {
        k: v.copy() if isinstance(v, list) else v
        for k, v in run.items()
        if k not in ("failures", "environment")
    }


def markdown(report):
    lines = [
        f"# StackLab {report['runId']}",
        f"Mode: {report['mode']}",
        f"Scenario: {report['scenarioId']} ({report['status']})",
        "",
        "## Environment",
    ]
    for c in report["environment"]:
        lines.append(
            f"- {c['name']} · {c.get('network', 'unknown')} · {c.get('version', 'unknown')}"
        )
    lines.extend(["", "## Timeline"])
    for t in report["timeline"]:
        lines.append(f"- {t['at']} {t['event']} — {t['detail']}")
    lines.extend(["", "## Findings"])
    for f in report["findings"]:
        lines.append(f"- {f['title']} — {f['detail']}")
    lines.extend(["", "## Failing probes"])
    for call in report["failures"]:
        lines.append(
            f"- {call['at']} {call['linkId']} {call['method']} ({call['status']}, {call['durationMs']} ms)"
        )
    return "\n".join(lines) + "\n"
