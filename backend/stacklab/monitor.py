import asyncio
import logging
from collections import deque
from datetime import datetime
from uuid import uuid4

import aiohttp
from aiohttp import web

from .probes import diagnose, now
from .scenarios import OUTAGE, SCENARIOS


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

    async def check(self, *, detecting=True):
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

        # Send the full replacement after incremental events, including an empty
        # list on recovery. A reconnecting UI resynchronizes on its next tick.
        self.publish("findings.updated", self.snapshot["findings"])
        run = self.active
        if run and detecting and "timeToDetectMs" not in run:
            expected = run["expectedRootCause"]
            for finding in self.snapshot["findings"]:
                if finding["isRootCause"] and expected in (
                    finding.get("componentId"),
                    finding.get("linkId"),
                ):
                    record(run, "root_cause_identified", finding["title"])
                    injected, detected = (
                        datetime.fromisoformat(t["at"].replace("Z", "+00:00"))
                        for t in run["timeline"][-2:]
                    )
                    run["timeToDetectMs"] = max(
                        0, round((detected - injected).total_seconds() * 1000)
                    )
                    self.publish("run.updated", public(run))
                    break

    async def set_fault(self, scenario):
        try:
            await self.source.set_fault(scenario)
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
            return False
        self.restore_pending = scenario is not None
        return True

    async def start(self, duration, scenario=OUTAGE):
        if scenario not in self.source.scenarios:
            raise web.HTTPNotFound(text="Scenario unavailable in this mode")
        definition = SCENARIOS[scenario]
        async with self.lock:
            if self.active or self.restore_pending:
                raise web.HTTPConflict(
                    text="Wait for the current run to restore the proxy"
                )
            await self.check()
            if any(c["health"] != "healthy" for c in self.snapshot["components"]):
                raise web.HTTPConflict(text="A healthy regtest baseline is required")
            started = now()
            # Even a lost control response may have applied the change.
            self.restore_pending = True
            if not await self.set_fault(scenario):
                await self.set_fault(None)
                raise web.HTTPBadGateway(text="Cannot confirm proxy state")
            self.deadline = asyncio.get_running_loop().time() + duration
            key = "run_" + uuid4().hex
            run = {
                "runId": key,
                "scenarioId": scenario,
                "expectedRootCause": definition["expectedRootCause"],
                "startedAt": started,
                "status": "running",
                "timeline": [],
                "findings": [],
                "failures": [],
                "environment": self.snapshot["components"],
                "links": self.snapshot["links"],
                "durationSec": duration,
            }
            if len(self.runs) >= 50:
                del self.runs[next(iter(self.runs))]
            self.active = self.runs[key] = run
            run["timeline"].append(
                {"at": started, "event": "started", "detail": definition["name"]}
            )
            record(run, "fault_injected", f"{scenario} for {duration}s")
            self.publish("run.updated", public(run))
            await self.check()
            return {"runId": key, "status": run["status"]}

    async def finish(self, stopped=False):
        run = self.active
        restored = await self.set_fault(None)
        record(
            run,
            "fault_removed" if restored else "restore_failed",
            "Fault removed" if restored else "Could not confirm recovery. Retrying.",
        )
        await self.check(detecting=False)
        observed = "timeToDetectMs" in run
        recovered = all(c["health"] == "healthy" for c in self.snapshot["components"])
        record(
            run,
            "recovered" if recovered and restored else "not_recovered",
            "All probes healthy"
            if recovered and restored
            else "Recovery not confirmed",
        )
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
                        await self.set_fault(None)
                    await self.check()
            await asyncio.sleep(1)

    async def close(self):
        if self.restore_pending and not await self.set_fault(None):
            logging.getLogger(__name__).error(
                "Restore failed. Enable stacklab-zebra in Toxiproxy manually."
            )


def public(run):
    return {
        k: v.copy() if isinstance(v, list) else v
        for k, v in run.items()
        if k not in ("failures", "environment", "links")
    }


def build_report(run, mode):
    # Preserve the original run fields for consumers of the v0.1 backend.
    result = dict(run, mode=mode)
    result.update(
        stacklabReport="v0.1",
        generatedAt=now(),
        run={
            "id": run["runId"],
            "scenario": SCENARIOS[run["scenarioId"]],
            "status": run["status"],
            "startedAt": run["startedAt"],
            "finishedAt": run.get("finishedAt"),
            "timeToDetectSec": run["timeToDetectMs"] / 1000
            if "timeToDetectMs" in run
            else None,
        },
        failingRequests=run["failures"],
        reproduce={
            "command": f"stacklab run {run['scenarioId']} --duration {run['durationSec']}",
            "note": f"Run against the same component versions with the API in {mode} mode.",
        },
    )
    return result


def markdown(report):
    lines = [
        f"# StackLab {report['runId']}",
        f"Mode: {report['mode']}",
        f"Scenario: {report['scenarioId']} ({report['status']})",
        f"Expected cause: {report['expectedRootCause']}",
        f"Time to detect: {report['timeToDetectMs']} ms"
        if "timeToDetectMs" in report
        else "Expected cause not detected",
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
    lines.extend(
        [
            "",
            "## Reproduce",
            report["reproduce"]["note"],
            "",
            "```sh",
            report["reproduce"]["command"],
            "```",
        ]
    )
    return "\n".join(lines) + "\n"
