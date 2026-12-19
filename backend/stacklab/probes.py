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

CUT = "zaino->zebra"
GRPC = "zallet->zaino"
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
    cut = False
    endpoints: ClassVar = {key: "demo://" + key for key in ("zebra", "zaino", "zallet")}

    async def set_cut(self, cut):
        self.cut = cut

    async def sample(self):
        h = 200 + int(time.monotonic() // 3)
        if not self.cut or not hasattr(self, "height"):
            self.height = h
        node = chain("regtest", h, h)
        return [
            capture("probe->zebra", "getblockchaininfo", node, 4),
            capture(
                CUT,
                "getblockchaininfo",
                {} if self.cut else node,
                9,
                "error" if self.cut else None,
            ),
            capture(GRPC, "GetLightdInfo", chain("regtest", self.height, h), 12),
            capture("probe->zallet", "getwalletinfo", {}, 6),
        ]


class Regtest:
    mode = "regtest"
    endpoints: ClassVar = {
        "zebra": "http://127.0.0.1:29232",
        "zaino": "127.0.0.1:28137",
        "zallet": "http://127.0.0.1:50232",
    }
    via_proxy = "http://127.0.0.1:29233"
    control = "http://127.0.0.1:28474/proxies/stacklab-zebra"

    def __init__(self, session, channel):
        self.session = session
        self.info = channel.unary_unary(INFO, response_deserializer=Info.FromString)

    async def set_cut(self, cut):
        enabled = not cut
        async with self.session.post(
            self.control, json={"enabled": enabled}, allow_redirects=False
        ) as response:
            response.raise_for_status()
            state = await response.json()
            if not isinstance(state, dict) or state.get("enabled") is not enabled:
                raise ValueError("proxy state not confirmed")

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
        )


def diagnose(source, calls):
    direct, via, index, wallet = calls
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
            node.update(version="demo", network="regtest")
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
                    "isRootCause": False,
                }
            )

    links = []
    for call in (via, index) if source.mode == "demo" else (via,):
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

    if source.mode == "regtest":
        # Z3 runs the wallet's own indexer. This link is configured but unobserved.
        links.append(
            {
                "id": "zallet->zebra",
                "from": "zallet",
                "to": "zebra",
                "protocol": "json-rpc",
                "health": "unknown",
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
                    "title": "Zebra ↔ Zaino link down",
                    "detail": "Zebra answers directly but the same call through the proxy failed.",
                    "isRootCause": True,
                },
            )
    if nodes["zaino"]["health"] != "healthy" and source.mode == "demo":
        nodes["zallet"]["health"] = "degraded"
        if not index["error"]:
            links[1]["health"] = "degraded"
    return {
        "checkedAt": now(),
        "components": list(nodes.values()),
        "links": links,
        "findings": findings,
    }
