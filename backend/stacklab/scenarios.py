"""Capabilities advertised by each backend mode."""

CUT = "zaino->zebra"
WALLET = "zallet->zebra"
OUTAGE = "zaino-zebra-cut"
STALL = "zebra-stall"
SLOW = "zebra-slow-rpc"
MISMATCH = "zallet-network-mismatch"

SCENARIOS = {
    OUTAGE: {
        "id": OUTAGE,
        "name": "Zaino loses link to Zebra",
        "description": "Interrupt the Zaino to Zebra connection, then restore it.",
        "targets": [CUT],
        "expectedRootCause": CUT,
    },
    STALL: {
        "id": STALL,
        "name": "Zebra stops syncing",
        "description": "Pause block production while Zebra continues to answer RPC.",
        "targets": ["zebra"],
        "expectedRootCause": "zebra",
    },
    SLOW: {
        "id": SLOW,
        "name": "Zebra RPC latency spike",
        "description": "Delay Zebra RPC responses to both indexers by 2.3 seconds.",
        "targets": [CUT, WALLET],
        "expectedRootCause": "zebra",
    },
    MISMATCH: {
        "id": MISMATCH,
        "name": "Zallet configured for the wrong network",
        "description": "Use testnet for Zallet while its upstream serves regtest.",
        "targets": ["zallet"],
        "expectedRootCause": "zallet",
    },
}
