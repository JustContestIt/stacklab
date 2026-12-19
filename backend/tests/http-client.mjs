// Node 24+ can load the frontend TypeScript client directly.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { HttpApi } from "../../frontend/src/api/http.ts";

const client = new HttpApi(process.argv[2] ?? "http://127.0.0.1:8080/api");
const scenarios = await client.getScenarios();
const mining = process.argv[3] === "--regtest-mining";
const live = mining || process.argv[3] === "--regtest";
const graph = await client.getTopology();
assert.equal(graph.components.length, live ? 3 : 5);
assert.deepEqual(scenarios.map(s => s.id).sort(), live
  ? ["zaino-zebra-cut", "zebra-slow-rpc", ...(mining ? ["zebra-stall"] : [])]
  : ["zaino-zebra-cut", "zallet-network-mismatch", "zebra-slow-rpc", "zebra-stall"]);
const events = [];
const unsubscribe = client.subscribe((event) => events.push(event));
try {
  for (let n = 0; !events.length && n < 60; ++n) await sleep(50);
  assert.ok(events.length, "no WebSocket events received");
  for (const { id, expectedRootCause } of scenarios) {
    events.length = 0;
    const { runId } = await client.runScenario(id, live ? 3 : 1);
    assert.deepEqual((await client.getDiagnostics()).findings, []);
    for (let n = 0; n < 200; ++n) {
      if (events.some(e => e.type === "run.updated" && e.data.runId === runId && e.data.status === "passed")) break;
      await sleep(50);
    }
    const run = await client.getRun(runId);
    assert.equal(run.status, "passed");
    assert.ok(run.timeToDetectMs > 0);
    assert.ok(events.some(e => e.type === "findings.updated" &&
      e.data.some(f => f.isRootCause && (f.linkId ?? f.componentId) === expectedRootCause)));
    assert.ok(events.some(e => e.type === "run.updated" && e.data.runId === runId && e.data.status === "passed"));
    assert.deepEqual(events.filter(e => e.type === "findings.updated").at(-1)?.data, []);
    assert.ok((await client.getRequests({ runId })).length);
    assert.equal(JSON.parse(await client.getReport(runId, "json")).runId, runId);
    assert.match(await client.getReport(runId, "md"), /Time to detect:/);
    console.log(id, "passed", run.timeToDetectMs, "ms");
  }
  const { runId } = await client.runScenario(scenarios[0].id);
  assert.equal((await client.stopRun(runId)).status, "stopped");
} finally {
  unsubscribe();
}
