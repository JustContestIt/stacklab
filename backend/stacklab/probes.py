"""Only project public diagnostic fields. Never retain raw RPC bodies or errors."""

import asyncio
import os
import re
import time
from datetime import datetime, timezone
from typing import ClassVar
from uuid import uuid4

import aiohttp
import grpc
from google.protobuf.message import DecodeError

from .lightd_pb2 import Info
from .scenarios import CUT, MISMATCH, OUTAGE, SCENARIOS, SLOW, STALL, WALLET

GRPC = "light-wallet->zaino"
INFO = "/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLightdInfo"
NETWORKS = {
    "main": "mainnet",
    "test": "testnet",
    "regtest": "regtest",
    "mainnet": "mainnet",
    "testnet": "testnet",
}


def now():
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def chain(network, height, tip):
    if type(height) is not int or height < 0:
        raise ValueError
    data = {"syncHeight": height}
    if type(tip) is int and tip >= 0:
        data["tipHeight"] = max(height, tip)
    name = NETWORKS.get(str(network).lower())
    if not name:
        raise ValueError("Unknown network")
    data["network"] = name
    return data


def capture(link, method, result, duration, error=None):
    return {
        "id": "req_" + uuid4().hex,
        "at": now(),
        "linkId": link,
        "protocol": "grpc" if method == "GetLightdInfo" else "json-rpc",
        "method": method,
        "request": {},
        "response": result,
        "durationMs": duration,
        "status": error or "ok",
        "error": error,
    }


class Demo:
    mode = "demo"
    scenarios = tuple(SCENARIOS)
    fault = None
    endpoints: ClassVar = {
        key: "demo://" + key
        for key in ("zebra", "zaino", "zallet", "light-wallet", "merchant")
    }

    async def set_fault(self, scenario):
        self.fault = scenario

    async def sample(self):
        tip = 200 + int(time.monotonic() // 3)
        cut = self.fault == OUTAGE
        slow = self.fault == SLOW
        mismatch = self.fault == MISMATCH
        # Advance simulated chain time at injection so even short runs show lag.
        if self.fault != STALL or not hasattr(self, "height"):
            self.height = tip
        if self.fault == STALL:
            tip += 4
        if not cut or not hasattr(self, "index_height"):
            self.index_height = self.height
        node = chain("regtest", self.height, tip)
        return [
            capture("probe->zebra", "getblockchaininfo", node, 4),
            capture(
                CUT,
                "getblockchaininfo",
                {} if cut else node,
                2309 if slow else 9,
                "error" if cut else None,
            ),
            capture(
                GRPC,
                "GetLightdInfo",
                chain("regtest", self.index_height, self.height),
                12,
            ),
            capture(
                "merchant->zallet",
                "getwalletinfo",
                {"network": "testnet" if mismatch else "regtest"},
                6,
            ),
            capture(
                WALLET,
                "getblockchaininfo",
                {} if mismatch else node,
                2308 if slow else 8,
                "error" if mismatch else None,
            ),
        ]


class Regtest:
    mode = "regtest"
    scenarios = (OUTAGE, SLOW)
    endpoints: ClassVar = {
        "zebra": "http://127.0.0.1:29232",
        "zaino": "127.0.0.1:28137",
        "zallet": "http://127.0.0.1:50232",
    }
    via_proxy = "http://127.0.0.1:29233"
    wallet_proxy = "http://127.0.0.1:29234"
    toxics = "http://127.0.0.1:28474/proxies/stacklab-rpc/toxics"
    control = "http://127.0.0.1:28474/proxies/stacklab-zebra"

    def __init__(self, session, channel, *, allow_mining=False):
        self.stall_height = None
        if allow_mining:
            self.scenarios = (*self.scenarios, STALL)
        self.session = session
        self.pending = None
        self.info = channel.unary_unary(INFO, response_deserializer=Info.FromString)

    async def advance_regtest(self):
        # Only called for an explicitly enabled, manually mined Z3 test chain.
        url = self.endpoints["zebra"]
        before = await self.rpc(url, "getblockchaininfo")
        if STALL not in self.scenarios or before.get("network") != "regtest":
            raise ValueError("Requires an opted-in regtest node")
        async with self.session.post(
            url,
            allow_redirects=False,
            json={"jsonrpc": "2.0", "method": "generate", "params": [1], "id": 1},
        ) as response:
            response.raise_for_status()
            body = await response.json(content_type=None)
            if (
                not isinstance(body, dict)
                or body.get("error")
                or not isinstance(body.get("result"), list)
            ):
                raise ValueError("Regtest generation failed")
        after = await self.rpc(url, "getblockchaininfo")
        if (
            after.get("network") != "regtest"
            or after["syncHeight"] <= before["syncHeight"]
        ):
            raise ValueError("Regtest tip failed to advance")
        return after["syncHeight"]

    async def set_fault(self, scenario):
        if scenario == STALL:
            self.stall_height = await self.advance_regtest()
            self.pending = STALL
            return
        if self.pending == STALL and scenario is None:
            # No persistent configuration was changed. Never retry generation
            # after an ambiguous timeout as that could create extra blocks.
            self.stall_height = None
            self.pending = None
            await self.advance_regtest()
            return
        if scenario is not None:
            # Keep the intended change until teardown succeeds, including ambiguous timeouts.
            self.pending = scenario
        if self.pending == SLOW:
            name = "stacklab-latency"
            if scenario is None:
                async with self.session.delete(
                    f"{self.toxics}/{name}", allow_redirects=False
                ) as response:
                    if response.status not in (204, 404):
                        raise ValueError("Could not remove latency")
            else:
                toxic = {
                    "name": name,
                    "type": "latency",
                    "stream": "downstream",
                    "attributes": {"latency": 2300, "jitter": 0},
                }
                async with self.session.post(
                    self.toxics, json=toxic, allow_redirects=False
                ) as response:
                    response.raise_for_status()
                    state = await response.json()
                    if not isinstance(state, dict) or state.get("name") != name:
                        raise ValueError("Latency not confirmed")
        elif self.pending == OUTAGE:
            enabled = scenario is None
            async with self.session.post(
                self.control, json={"enabled": enabled}, allow_redirects=False
            ) as response:
                response.raise_for_status()
                state = await response.json()
                if not isinstance(state, dict) or state.get("enabled") is not enabled:
                    raise ValueError("proxy state not confirmed")
        self.pending = scenario

    async def rpc(self, url, method):
        headers = {}
        if method == "getwalletinfo":
            headers["Authorization"] = aiohttp.encode_basic_auth(
                "zebra", os.getenv("Z3_REGTEST_RPC_ROUTER_PASSWORD", "zebra")
            )
        async with self.session.post(
            url,
            headers=headers,
            allow_redirects=False,
            timeout=aiohttp.ClientTimeout(total=4),
            json={"jsonrpc": "2.0", "method": method, "id": 1, "params": []},
        ) as response:
            response.raise_for_status()
            body = await response.json(content_type=None)
            if (
                not isinstance(body, dict)
                or body.get("error")
                or not isinstance(body.get("result"), dict)
            ):
                raise ValueError
            result = body["result"]
            if method == "getwalletinfo":
                return {}
            # Zebra 6 reports "test" for regtest too. Verify Z3's activation schedule.
            network = result.get("chain")
            upgrades = result.get("upgrades")
            if network == "test" and isinstance(upgrades, dict):
                heights = {
                    u["name"]: u.get("activationheight")
                    for u in upgrades.values()
                    if isinstance(u, dict) and isinstance(u.get("name"), str)
                }
                if heights.get("Canopy") == 1 and heights.get("NU5") == 2:
                    network = "regtest"
            return chain(
                network,
                result.get("blocks"),
                result.get("headers")
                if network == "regtest"
                else result.get("estimatedheight", result.get("headers")),
            )

    async def lightd(self):
        info = await self.info(b"", timeout=2)
        if not info.chain:
            raise ValueError
        network = (
            "regtest" if info.chain == "test" and info.sapling == 1 else info.chain
        )
        data = chain(
            network, info.height, None if network == "regtest" else info.estimated
        )
        if re.fullmatch(r"v?[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}", info.version):
            data["version"] = info.version
        return data

    async def measure(self, link, method, call):
        start = time.monotonic()
        error, result = None, {}
        try:
            result = await call
        except asyncio.TimeoutError:
            error = "timeout"
        except grpc.RpcError as exc:
            error = (
                "timeout"
                if exc.code() == grpc.StatusCode.DEADLINE_EXCEEDED
                else "error"
            )
        except (aiohttp.ClientError, ValueError, DecodeError):
            error = "error"
        return capture(
            link, method, result, round((time.monotonic() - start) * 1000), error
        )

    async def sample(self):
        method = "getblockchaininfo"
        return await asyncio.gather(
            self.measure(
                "probe->zebra", method, self.rpc(self.endpoints["zebra"], method)
            ),
            self.measure(CUT, method, self.rpc(self.via_proxy, method)),
            self.measure("probe->zaino", "GetLightdInfo", self.lightd()),
            self.measure(
                "probe->zallet",
                "getwalletinfo",
                self.rpc(self.endpoints["zallet"], "getwalletinfo"),
            ),
            self.measure(WALLET, method, self.rpc(self.wallet_proxy, method)),
        )


def diagnose(source, calls):
    direct, via, index, wallet, wallet_via = calls
    findings = []
    nodes = {}
    for key, call in zip(("zebra", "zaino", "zallet"), (direct, index, wallet)):
        data = call["response"].copy()
        network = data.pop("network", None)
        version = data.pop("version", None)
        if (
            key == "zaino"
            and network == "regtest"
            and direct["response"].get("network") == "regtest"
        ):
            data["tipHeight"] = direct["response"]["syncHeight"]
        node = nodes[key] = {
            "id": key,
            "kind": key,
            "name": key.capitalize(),
            "endpoint": source.endpoints[key],
            "metrics": dict(data, latencyMs=call["durationMs"]),
            "lastCheckedAt": call["at"],
            "health": "healthy",
        }
        if version:
            node["version"] = version
        if network:
            node["network"] = network
        if source.mode == "demo":
            node.update(version="demo", network=network or "regtest")
        if call["error"]:
            node["health"] = "down"
            findings.append(
                {
                    "severity": "error",
                    "componentId": key,
                    "title": f"{key.capitalize()} probe failed",
                    "detail": f"{call['method']} returned {call['error']}",
                    "isRootCause": not (key == "zaino" and via["error"]),
                }
            )
        elif network and network != "regtest":
            node["health"] = "degraded"
            findings.append(
                {
                    "severity": "error",
                    "componentId": key,
                    "title": "Network mismatch",
                    "detail": f"Expected regtest, observed {network}",
                    "isRootCause": True,
                }
            )
        elif data.get("tipHeight", 0) - data.get("syncHeight", 0) > 2:
            node["health"] = "degraded"
            findings.append(
                {
                    "severity": "warning",
                    "componentId": key,
                    "title": "Sync lag",
                    "detail": "More than two blocks behind the reported tip",
                    "isRootCause": key == "zebra",
                }
            )

    # An idle regtest chain is normal outside a controlled advancement check.
    if (
        source.mode == "regtest"
        and source.stall_height is not None
        and not direct["error"]
        and direct["response"]["syncHeight"] == source.stall_height
    ):
        nodes["zebra"]["health"] = "degraded"
        findings.append(
            {
                "severity": "warning",
                "componentId": "zebra",
                "title": "Zebra tip stalled",
                "detail": f"RPC is reachable but the controlled regtest tip remains at {source.stall_height}.",
                "isRootCause": True,
            }
        )
    links = []
    for call in (
        (via, wallet_via, index, wallet) if source.mode == "demo" else (via, wallet_via)
    ):
        client, server = call["linkId"].split("->")
        link = {
            "id": call["linkId"],
            "from": client,
            "to": server,
            "protocol": call["protocol"],
            "latencyMs": call["durationMs"],
            "health": "healthy",
        }
        if call["error"]:
            link.update(health="down", error=call["error"])
        links.append(link)

    if wallet_via["error"] and source.mode == "regtest":
        nodes["zallet"].update(health="down")
        if not direct["error"]:
            findings.append(
                {
                    "severity": "error",
                    "linkId": WALLET,
                    "title": "Zallet ↔ Zebra link down",
                    "detail": "The shared Zebra proxy failed while direct RPC succeeded.",
                    "isRootCause": True,
                }
            )
    if via["error"]:
        nodes["zaino"]["health"] = "down"
        if not direct["error"]:
            findings.insert(
                0,
                {
                    "severity": "error",
                    "linkId": CUT,
                    "title": "Zaino ↔ Zebra link down",
                    "detail": "Zebra answers directly but the same call through the proxy failed.",
                    "isRootCause": True,
                },
            )
    if all(
        link["health"] == "healthy" and link["latencyMs"] > 2000 for link in links[:2]
    ):
        nodes["zebra"]["health"] = "degraded"
        findings.append(
            {
                "severity": "warning",
                "componentId": "zebra",
                "title": "Slow Zebra RPC",
                "detail": "Both independent clients waited more than two seconds for Zebra.",
                "isRootCause": True,
            }
        )
        for link in links[:2]:
            link["health"] = "degraded"
    if nodes["zebra"]["health"] != "healthy":
        for key in ("zaino", "zallet"):
            if nodes[key]["health"] == "healthy":
                nodes[key]["health"] = "degraded"
    if source.mode == "demo":
        for name, call, dependency, link in (
            ("Light wallet", index, "zaino", links[2]),
            ("Merchant", wallet, "zallet", links[3]),
        ):
            key = link["from"]
            if nodes[dependency]["health"] != "healthy":
                link["health"] = "degraded"
                findings.append(
                    {
                        "severity": "warning",
                        "componentId": key,
                        "title": f"{name} data may be stale",
                        "detail": f"Check upstream service {dependency}.",
                        "isRootCause": False,
                    }
                )
            nodes[key] = {
                "id": key,
                "kind": "app",
                "name": name,
                "version": "demo",
                "network": "regtest",
                "endpoint": source.endpoints[key],
                "health": link["health"],
                "metrics": {"latencyMs": call["durationMs"]},
                "lastCheckedAt": call["at"],
            }
    for key, node in nodes.items():
        node["status"] = next(
            (f["title"] for f in findings if f.get("componentId") == key),
            node["health"],
        )
    if via["error"]:
        nodes["zaino"]["status"] = "Cannot reach Zebra"
    return {
        "checkedAt": now(),
        "components": list(nodes.values()),
        "links": links,
        "findings": findings,
    }
