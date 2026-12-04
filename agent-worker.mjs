import { FetchRequest, JsonRpcProvider } from "./ethers.js";
import { PUBLIC_RPC, SEPOLIA } from "./sepolia-network.mjs?release=8d530217b1bf";
import { runAgentTrial } from "./agent-trial.mjs?release=8d530217b1bf";

const scope = self.registration.scope;
const recordURL = new URL("agent-checkpoint", scope).href;
const cache = caches.open("commontab-agent-v1:" + scope);
const revision = new URL(import.meta.url).search;
let job;

self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);

async function read() {
  const entry = await (await cache).match(recordURL);
  return entry ? entry.json() : null;
}

async function save(state, plan) {
  await (await cache).put(recordURL, Response.json({ state, plan }));
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  for (const client of clients) {
    if (client.url.startsWith(scope))
      client.postMessage({ type: "agent-state", state });
  }
}

async function work(action) {
  let entry = await read();
  if (
    action === "resume" &&
    (!entry || ["paid", "error"].includes(entry.state.phase))
  )
    return;
  if (action === "new" || entry?.state.phase === "paid") entry = null;
  if (entry?.state.phase === "error") {
    entry = entry.plan
      ? {
          state: { ...entry.state, phase: entry.state.resumeFrom },
          plan: entry.plan,
        }
      : null;
  }
  let state = entry?.state || { phase: "preparing" },
    plan = entry?.plan || null;
  const connection = new FetchRequest(PUBLIC_RPC);
  connection.timeout = 20000;
  const rpc = new JsonRpcProvider(connection, SEPOLIA, {
    staticNetwork: true,
    batchMaxCount: 1,
  });
  try {
    await save(state, plan);
    const response = await fetch(new URL("CommonTab.json" + revision, scope));
    if (!response.ok) throw Error("Could not load the settlement contract.");
    await runAgentTrial(
      rpc,
      await response.json(),
      entry,
      async (next, packet) => {
        state = next;
        plan = packet;
        await save(state, plan);
      },
    );
  } catch (error) {
    await save(
      {
        ...state,
        resumeFrom: state.phase,
        phase: "error",
        error: error?.error?.message || error.shortMessage || error.message,
      },
      plan,
    );
  } finally {
    rpc.destroy();
  }
}

function launch(action) {
  if (!job)
    job = work(action).finally(() => {
      job = null;
    });
  return job;
}

self.addEventListener("message", (event) => {
  if (
    !event.source?.url?.startsWith(scope) ||
    event.data?.type !== "agent-trial"
  )
    return;
  const action = event.data.action;
  if (action === "start" || action === "new") {
    event.waitUntil(launch(action));
  } else if (action === "status") {
    event.waitUntil(
      (async () => {
        const entry = await read();
        event.source.postMessage({
          type: "agent-state",
          state: entry?.state || null,
        });
        if (entry && !["paid", "error"].includes(entry.state.phase))
          await launch("resume");
      })(),
    );
  }
});
