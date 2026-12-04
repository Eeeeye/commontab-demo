import { formatEther } from "./ethers.js";

const get = (id) => document.getElementById(id);
const weth = (amount) =>
  Number(formatEther(amount)).toLocaleString("en-US", {
    maximumSignificantDigits: 8,
  }) + " WETH";
const start = get("startAgent");
let worker, lastState, foreground, fallbackEntry;

function render(state) {
  lastState = state;
  const phase = state?.phase || "idle";
  const running = !["idle", "paid", "error"].includes(phase);
  start.disabled = running;
  start.textContent =
    phase === "paid"
      ? "Run agent trial again"
      : phase === "error"
        ? "Retry agent trial"
        : running
          ? "Agent trial in progress"
          : "Start agent trial";
  get("newAgent").hidden = phase !== "error" || !state?.invoice;
  const statuses = {
    idle: foreground
      ? "Keep this viewer open while the trial runs in this browser."
      : "",
    preparing: "Preparing the invoice and reading the public Uniswap pool…",
    signed:
      "Three test wallets signed and disconnected. The agent now checks their fixed budget.",
    waiting:
      "All three wallets are offline. The agent is waiting. Nobody has been debited.",
    ready:
      "The new quote fits the original cap. The agent is settling with the same signatures.",
    paid: "Payment verified. The studio received 90.00 test USDC. Nobody signed again.",
    error: "The trial paused. " + (state?.error || "Please retry."),
  };
  get("agentStatus").textContent = statuses[phase];
  get("agentSteps").hidden = !state?.invoice;
  get("agentDetails").hidden = !state?.invoice;
  if (!state?.invoice) return;
  get("signedStep").textContent =
    "3 of 3 signed. The WETH payer capped their share at " +
    weth(state.cap) +
    ".";
  get("waitingStep").textContent = state.firstQuote
    ? "The pool required " +
      weth(state.firstQuote) +
      ". 0 wallets debited. The studio received 0.00 USDC."
    : "Checking the first quote…";
  get("paidStep").textContent =
    phase === "paid"
      ? "The agent spent " +
        weth(state.spent) +
        ". " +
        state.debits.length +
        " wallets debited, " +
        state.swaps +
        " payment swap, " +
        state.received +
        " USDC to the studio."
      : state.nextQuote
        ? "The pool now asks " +
          weth(state.nextQuote) +
          ". Verifying settlement…"
        : "The agent will check again after the trial market moves.";
  for (const [id, done] of [
    ["signedStep", true],
    ["waitingStep", !!state.firstQuote],
    ["paidStep", phase === "paid"],
  ]) {
    get(id).parentElement.toggleAttribute("data-done", done);
  }
  get("agentInvoice").textContent = state.invoice;
  get("agentAuthorization").textContent = state.authorization;
  get("agentBlock").textContent = state.baseBlock.toLocaleString("en-US");
  get("agentTime").textContent = state.settledAt
    ? new Date(state.settledAt).toISOString()
    : "Pending";
}

async function runForeground(fresh) {
  start.disabled = true;
  const { runAgentTrial } = await import("./agent-trial.mjs?release=8d530217b1bf");
  const { JsonRpcProvider } = await import("./ethers.js");
  const { PUBLIC_RPC, SEPOLIA } = await import("./sepolia-network.mjs?release=8d530217b1bf");
  if (fresh || fallbackEntry?.state.phase === "paid") fallbackEntry = null;
  if (fallbackEntry?.state.phase === "error") {
    fallbackEntry = fallbackEntry.plan
      ? {
          ...fallbackEntry,
          state: {
            ...fallbackEntry.state,
            phase: fallbackEntry.state.resumeFrom,
          },
        }
      : null;
  }
  let state = fallbackEntry?.state || { phase: "preparing" },
    plan = fallbackEntry?.plan;
  render(state);
  const rpc = new JsonRpcProvider(PUBLIC_RPC, SEPOLIA, {
    staticNetwork: true,
    batchMaxCount: 1,
  });
  try {
    const response = await fetch(new URL("./CommonTab.json", import.meta.url));
    if (!response.ok) throw Error("Could not load the settlement contract.");
    await runAgentTrial(
      rpc,
      await response.json(),
      fallbackEntry,
      async (next, packet) => {
        state = next;
        plan = packet;
        fallbackEntry = { state, plan };
        render(state);
      },
    );
  } catch (error) {
    state = {
      ...state,
      resumeFrom: state.phase,
      phase: "error",
      error: error?.error?.message || error.message,
    };
    fallbackEntry = { state, plan };
    render(state);
  } finally {
    rpc.destroy();
  }
}

function request(action) {
  if (worker) {
    start.disabled = true;
    worker.postMessage({ type: "agent-trial", action });
  } else {
    runForeground(action === "new").catch((error) =>
      render({ phase: "error", error: error.message }),
    );
  }
}
start.onclick = () => request("start");
get("newAgent").onclick = () => request("new");
try {
  if (!navigator.serviceWorker)
    throw Error("Background workers are unavailable.");
  const workerURL = new URL("./agent-worker.mjs?release=8d530217b1bf", import.meta.url);
  workerURL.search = new URL(import.meta.url).search;
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (
      worker &&
      event.source?.scriptURL === worker.scriptURL &&
      event.data?.type === "agent-state"
    )
      render(event.data.state);
  });
  const registration = await navigator.serviceWorker.register(workerURL, {
    type: "module",
    updateViaCache: "none",
  });
  if (!registration.active) {
    const incoming = registration.installing || registration.waiting;
    if (!incoming) throw Error("No background worker could start.");
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(false), 15000);
      function finish(ok) {
        clearTimeout(timeout);
        incoming.removeEventListener("statechange", changed);
        if (ok) resolve();
        else reject(Error("The background worker could not activate."));
      }
      function changed() {
        if (incoming.state === "activated") finish(true);
        else if (incoming.state === "redundant") finish(false);
      }
      incoming.addEventListener("statechange", changed);
      changed();
    });
  }
  worker = registration.active;
  if (!worker) throw Error("The background worker is unavailable.");
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    worker = registration.active || worker;
    worker.postMessage({ type: "agent-trial", action: "status" });
  });
  worker.postMessage({ type: "agent-trial", action: "status" });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden)
      worker.postMessage({ type: "agent-trial", action: "status" });
  });
} catch {
  foreground = true;
  render(lastState || null);
}
