import asyncio
import json

import pytest
from aiohttp.test_utils import TestClient, TestServer

from stacklab.__main__ import create_app
from stacklab.probes import CUT

START = "/api/scenarios/zaino-zebra-cut/run"


@pytest.fixture
async def client():
    async with TestClient(TestServer(create_app())) as client:
        yield client


async def test_demo(client):
    graph = await (await client.get("/api/topology")).json()
    assert len(graph["links"]) == 2
    assert [n["health"] for n in graph["components"]] == ["healthy"] * 3
    scenario = (await (await client.get("/api/scenarios")).json())[0]
    assert scenario["targets"] == [CUT]
    async with client.ws_connect("/ws") as ws:
        run = await (await client.post(START)).json()
        assert run["status"] == "running"
        kinds = set()
        for _ in range(35):
            message = await asyncio.wait_for(ws.receive_json(), 2)
            kinds.add(message["type"])
            if message["type"] == "run.updated":
                assert message["data"]["runId"] == run["runId"]
                break
        assert kinds == {
            "run.updated",
            "component.updated",
            "link.updated",
            "finding.added",
            "request.captured",
        }
    assert (await client.post(START)).status == 409
    data = await (await client.get("/api/diagnostics")).json()
    assert [n["health"] for n in data["components"]] == ["healthy", "down", "degraded"]
    assert data["findings"][0]["linkId"] == CUT
    calls = await (
        await client.get(
            "/api/requests",
            params={
                "componentId": "zaino",
                "linkId": CUT,
                "runId": run["runId"],
                "limit": 1,
            },
        )
    ).json()
    assert len(calls) == 1 and calls[0]["status"] == "error"
    path = "/api/runs/" + run["runId"]
    for _ in range(2):
        assert (await (await client.post(path + "/stop")).json())["status"] == "stopped"
    assert not (await (await client.get("/api/diagnostics")).json())["findings"]
    report = await (await client.get(path + "/report")).json()
    assert report["failures"][0]["id"] == calls[0]["id"]
    assert report["finishedAt"] and report["findings"]
    assert report["mode"] == "demo"
    assert CUT in await (await client.get(path + "/report?format=md")).text()
    assert (await client.get(path + "/report?format=xml")).status == 400


async def test_expiry(client):
    run = await (await client.post(START, json={"durationSec": 1})).json()
    for _ in range(40):
        await asyncio.sleep(0.1)
        info = await (await client.get("/api/runs/" + run["runId"])).json()
        if info["status"] != "running":
            break
    assert info["status"] == "passed"
    assert [t["event"] for t in info["timeline"]] == [
        "fault_injected",
        "fault_removed",
        "finished",
    ]


async def test_validation(client):
    for body in (
        [],
        None,
        {"durationSec": True},
        {"durationSec": 301},
        {"durationSec": 0},
    ):
        assert (await client.post(START, data=json.dumps(body))).status == 400
    assert (await client.get("/api/runs/unknown")).status == 404
    assert (await client.get("/api/requests?limit=-1")).status == 400
    assert (
        await client.post(START, headers={"Origin": "https://example.com"})
    ).status == 403
    origin = "http://localhost:5173"
    resp = await client.options(START, headers={"Origin": origin})
    assert resp.headers["Access-Control-Allow-Origin"] == origin
