import asyncio
import json
import os

import pytest
from aiohttp import ClientSession, web
from aiohttp.test_utils import TestClient, TestServer

from stacklab.__main__ import create_app
from stacklab.monitor import Monitor
from stacklab.probes import CUT, Demo, Regtest, diagnose


async def test_node_failure_is_not_link_failure():
    demo = Demo()
    await demo.set_fault("zaino-zebra-cut")
    calls = await demo.sample()
    calls[0].update(error="timeout", status="timeout", response={})
    data = diagnose(demo, calls)
    assert data["findings"][0]["componentId"] == "zebra"
    assert not any(f.get("linkId") == CUT for f in data["findings"])


async def test_failed_restore_retried_at_shutdown():
    class Flaky(Demo):
        failures = 1

        async def set_fault(self, cut):
            if not cut and self.failures:
                self.failures -= 1
                raise asyncio.TimeoutError
            await super().set_fault(cut)

    monitor = Monitor(Flaky())
    run = await monitor.start(10)
    await monitor.finish()
    assert monitor.runs[run["runId"]]["status"] == "failed"
    assert monitor.restore_pending
    await monitor.close()
    assert not monitor.source.fault


async def test_regtest_privacy_and_network(monkeypatch):
    secret = "do-not-export"

    async def rpc(request):
        method = (await request.json())["method"]
        if method == "getwalletinfo":
            return web.json_response({"result": {"balance": 123, "address": secret}})
        if method == "error":
            return web.json_response({"error": {"message": secret}})
        data = {"chain": "test", "blocks": 2, "bestblockhash": secret}
        if method == "getblockchaininfo":
            data["upgrades"] = {
                "a": {"name": "Canopy", "activationheight": 1},
                "b": {"name": "NU5", "activationheight": 2},
            }
        return web.json_response({"result": data})

    app = web.Application()
    app.router.add_post("/", rpc)
    monkeypatch.setenv("Z3_REGTEST_RPC_ROUTER_PASSWORD", "dummy")
    async with TestServer(app) as server, ClientSession() as session:
        url = str(server.make_url("/"))

        class Channel:
            def unary_unary(self, *args, **kwargs):
                return None

        source = Regtest(session, Channel())
        assert await source.rpc(url, "getwalletinfo") == {}
        assert (await source.rpc(url, "test"))["network"] == "testnet"
        data = await source.rpc(url, "getblockchaininfo")
        assert data == {"network": "regtest", "syncHeight": 2}
        error = await source.measure(CUT, "error", source.rpc(url, "error"))
        assert error["status"] == "error"
        assert secret not in json.dumps(error)


@pytest.mark.skipif(
    os.getenv("STACKLAB_TEST_REGTEST") != "1", reason="requires isolated Z3 + Toxiproxy"
)
@pytest.mark.parametrize(
    ("scenario", "cause"), [("zaino-zebra-cut", CUT), ("zebra-slow-rpc", "zebra")]
)
async def test_live_fault(scenario, cause):
    async with TestClient(TestServer(create_app("regtest"))) as client:
        diagnostics = await (await client.get("/api/diagnostics")).json()
        assert diagnostics["mode"] == "live-regtest"
        assert not diagnostics["findings"], diagnostics
        response = await client.post(
            f"/api/scenarios/{scenario}/run", json={"durationSec": 3}
        )
        assert response.status == 200, await response.text()
        run = await response.json()
        path = "/api/runs/" + run["runId"]
        for _ in range(30):
            await asyncio.sleep(0.5)
            data = await (await client.get(path + "/report")).json()
            if data["status"] != "running":
                break
        assert data["status"] == "passed", data
        assert any(
            f.get("linkId", f.get("componentId")) == cause and f["isRootCause"]
            for f in data["findings"]
        )
        if cause == CUT:
            assert any(c["linkId"] == CUT for c in data["failures"])
        else:
            assert data["timeToDetectMs"] >= 2000
            calls = await (
                await client.get("/api/requests", params={"runId": run["runId"]})
            ).json()
            assert {CUT, "zallet->zebra"} <= {
                call["linkId"] for call in calls if call["durationMs"] >= 2000
            }


async def test_grpc_regtest_and_sync_lag():
    from stacklab.lightd_pb2 import Info

    class Channel:
        def unary_unary(self, path, response_deserializer):
            async def get_info(request, timeout):
                assert path.endswith("/GetLightdInfo")
                info = Info(
                    chain="test",
                    sapling=1,
                    version="0.6.0",
                    height=2,
                    estimated=6680108,
                )
                return response_deserializer(info.SerializeToString())

            return get_info

    source = Regtest(None, Channel())
    info = await source.lightd()
    assert info == {"network": "regtest", "syncHeight": 2, "version": "0.6.0"}
    calls = await Demo().sample()
    calls[2]["response"] = info
    result = diagnose(source, calls)
    assert result["components"][1]["health"] == "degraded"
    assert result["findings"][0]["title"] == "Sync lag"
    assert result["links"][1]["id"] == "zallet->zebra"


@pytest.mark.skipif(
    os.getenv("STACKLAB_TEST_MINING") != "1",
    reason="generates two disposable regtest blocks",
)
async def test_controlled_regtest_stall():
    async with TestClient(
        TestServer(create_app("regtest", allow_mining=True))
    ) as client:

        async def zebra():
            diagnostics = await (await client.get("/api/diagnostics")).json()
            return next(c for c in diagnostics["components"] if c["id"] == "zebra")

        before = await zebra()
        response = await client.post(
            "/api/scenarios/zebra-stall/run", json={"durationSec": 3}
        )
        assert response.status == 200, await response.text()
        run = await response.json()
        for _ in range(24):
            await asyncio.sleep(0.25)
            report = await (
                await client.get("/api/runs/" + run["runId"] + "/report")
            ).json()
            if report["status"] != "running":
                break
        assert report["status"] == "passed", report
        assert any(f["title"] == "Zebra tip stalled" for f in report["findings"])
        after = await zebra()
        assert after["health"] == "healthy"
        assert after["metrics"]["syncHeight"] == before["metrics"]["syncHeight"] + 2


async def test_generation_requires_opt_in_and_regtest():
    class Channel:
        def unary_unary(self, *args, **kwargs):
            return None

    for enabled, network in [(False, "regtest"), (True, "mainnet"), (True, "testnet")]:
        source = Regtest(None, Channel(), allow_mining=enabled)

        async def rpc(url, method, network=network):
            assert method == "getblockchaininfo"
            return {"network": network, "syncHeight": 2}

        source.rpc = rpc
        with pytest.raises(ValueError):
            await source.set_fault("zebra-stall")
        assert source.stall_height is None and source.pending is None
