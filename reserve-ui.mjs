import {
  FetchRequest,
  JsonRpcProvider,
  formatEther,
  formatUnits,
  parseEther,
  parseUnits,
} from "./ethers.js";
import { reserveBriefs } from "./reserve-model.mjs?release=8d530217b1bf";
import { openReserveRun } from "./reserve-trial.mjs?release=8d530217b1bf";
import { PUBLIC_RPC, SEPOLIA } from "./sepolia-network.mjs?release=8d530217b1bf";

const $ = (id) => document.getElementById(id);
const humanUSD = (value) =>
  Number(formatUnits(value, 6)).toLocaleString("en-US", {
    maximumFractionDigits: 6,
  });
const usd = (value) => humanUSD(value) + " USDC";
const weth = (value) => formatEther(value).replace(/\.0$/, "") + " WETH";
const names = {
  fund: "Fund payroll within the signed cap",
  stable_only: "Use available USDC only",
  report: "Inspect and report only",
};
const defaultCap = parseEther("0.025");
const connection = new FetchRequest(PUBLIC_RPC);
connection.timeout = 32_000;
const rpc = new JsonRpcProvider(connection, SEPOLIA, {
  staticNetwork: true,
  batchMaxCount: 1,
});
const release = new URL(import.meta.url).search;
const asset = (file) => new URL(file + release, import.meta.url).href;
async function json(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok)
    throw Error("Could not load " + new URL(url).pathname.split("/").at(-1));
  return res.json();
}
let run,
  result,
  mode,
  selected = "fund",
  active = false,
  worker;

function status(message) {
  $("status").textContent = message;
}
function add(title, message) {
  const line = document.createElement("li"),
    heading = document.createElement("b");
  heading.textContent = title;
  line.append(heading, document.createTextNode(message));
  $("log").append(line);
}
function showMode(label) {
  $("mode").textContent = label;
}
function busy(value) {
  active = value;
  $("mandateControls").disabled = value;
  $("checkpoint").disabled = value;
  $("alternative").disabled = value;
}
function reset() {
  if (active) return;
  run = result = undefined;
  $("receipt").hidden = $("checkpoint").hidden = true;
  $("log").replaceChildren();
  showMode("Ready");
  status(
    "Start a run to inspect the two vaults and verify the agent’s ENS identity.",
  );
}
function preset(key) {
  reset();
  selected = key;
  $("brief").value = reserveBriefs[key];
  $("cap").value = key === "fund" ? "0.025" : "0";
  for (const b of document.querySelectorAll("[data-preset]"))
    b.setAttribute("aria-pressed", String(b.dataset.preset === key));
}
function inputs() {
  const text = $("cap").value.trim();
  if (!/^(?:0|1)(?:\.\d{1,18})?$/.test(text))
    throw Error(
      "Enter a maximum sale between 0 and 1 WETH, with up to 18 decimal places.",
    );
  const cap = parseEther(text),
    target = parseUnits($("target").value.trim(), 6);
  if (
    cap > parseEther("1") ||
    target < parseUnits("1", 6) ||
    target > parseUnits("2000", 6)
  )
    throw Error("Choose 1–2,000 USDC and a maximum of 1 WETH.");
  return { cap, target };
}
function infer(brief, observation) {
  const workerURL = new URL("./planner-worker.mjs?release=8d530217b1bf", import.meta.url);
  workerURL.search = release;
  worker ??= new Worker(workerURL, { type: "module" });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.terminate();
      worker = undefined;
      reject(Error("Model load timed out. Retry or open a recorded run."));
    }, 150_000);
    worker.onerror = () => {
      clearTimeout(timer);
      worker.terminate();
      worker = undefined;
      reject(Error("The browser model could not start."));
    };
    worker.onmessage = ({ data }) => {
      if (data.loading !== undefined) {
        status("Loading FLAN-T5 in this browser · " + data.loading + " MB");
        return;
      }
      if (data.thinking) {
        status("The model is reading the funding instructions…");
        return;
      }
      clearTimeout(timer);
      if (data.error) reject(Error(data.error));
      else resolve(data.decision);
    };
    worker.postMessage({ id: 1, brief, observation, desk: "reserve" });
  });
}
function opening(e) {
  const available = BigInt(e.before.cash) + BigInt(e.before.liquid);
  add(
    "Inspect the reserve",
    usd(e.before.cash) +
      " in cash and " +
      usd(e.before.liquid) +
      " available from the liquid vault. " +
      usd(e.before.claim) +
      " in the queued vault is still locked.",
  );
  add(
    "Verify the named agent",
    e.name +
      " resolves to the funding signer and service card in this simulation.",
  );
  add(
    e.signed ? "Check the owner’s mandate" : "Read-only instruction",
    e.signed
      ? "Target " +
          usd(e.target) +
          " · maximum sale " +
          weth(e.cap) +
          ". The same authorization can be tested with either release outcome."
      : "The agent has no signed authority to fund the operations wallet.",
  );
  const gap = BigInt(e.target) > available ? BigInt(e.target) - available : 0n;
  add(
    "Schedule the funding check",
    usd(gap) +
      " is still needed from the queued claim or WETH. The trial compresses the wait until Friday.",
  );
}
function recordedKey(target, cap) {
  if (target !== parseUnits("1000", 6) || !selected) return null;
  if (selected === "report" || selected === "stable_only") return selected;
  if (cap === 1n) return "tight";
  return cap === defaultCap ? "standard" : null;
}
async function start(recorded) {
  if (active) return;
  reset();
  busy(true);
  mode = recorded ? "Recorded" : "Live";
  showMode(mode + " run");
  try {
    const { target, cap } = inputs();
    if (recorded) {
      const key = recordedKey(target, cap);
      if (!key)
        throw Error(
          "Recorded examples use 1,000 USDC and a preset instruction. Run live for custom amounts or wording.",
        );
      const snapshot = await json(asset("./reserve-evidence.json"));
      const cases = snapshot.runs[key];
      run = {
        evidence: cases.delayed,
        finish: (delayed) => cases[delayed ? "delayed" : "punctual"],
      };
      add(
        "Open verified recording",
        "Saved read-only execution at Sepolia block " +
          run.evidence.block.toLocaleString("en-US") +
          ". The recording uses the " +
          names[run.evidence.policy].toLowerCase() +
          " policy.",
      );
    } else {
      status("Loading the funding planner…");
      const decision = await infer($("brief").value.trim());
      if (!names[decision.tool])
        throw Error(
          "The model could not distinguish the requested action. Clarify the instruction or choose an example.",
        );
      if (selected && selected !== decision.tool)
        throw Error(
          "The model interpreted this differently from the selected permission. Choose a clearer instruction.",
        );
      add(
        "FLAN-T5 selected a policy",
        names[decision.tool] +
          ". The signed amount and limit are enforced independently.",
      );
      status(
        "Reading Sepolia and preparing disposable vaults and the ENS agent…",
      );
      const [desk, vault] = await Promise.all([
        json(asset("./ReserveDesk.json")),
        json(asset("./ReservePracticeVault.json")),
      ]);
      const endpoint = new URL("./reserve-card.json", window.location.href)
        .href;
      const live = await openReserveRun(
        rpc,
        { desk, vault },
        { target, cap, policy: decision.tool, endpoint },
      );
      const card = await json(live.evidence.ensEndpoint);
      if (
        card.chainId !== SEPOLIA ||
        card.service !== "payroll-funding-rehearsal" ||
        !card.actions.includes("fund_operations")
      )
        throw Error("The ENS-discovered service card is incompatible.");
      run = live;
    }
    opening(run.evidence);
    $("checkpoint").hidden = false;
    status(
      "Choose what happens to the queued withdrawal, then advance to the funding check.",
    );
    $("advance").focus({ preventScroll: true });
    if (window.matchMedia("(max-width:740px)").matches)
      $("checkpoint").scrollIntoView({ block: "center" });
  } catch (error) {
    run = undefined;
    showMode("Needs attention");
    status(
      (error.shortMessage || error.message) +
        (recorded ? "" : " A recorded Sepolia run is also available."),
    );
  } finally {
    busy(false);
  }
}
function rows(id, entries) {
  const dl = $(id);
  dl.replaceChildren();
  for (const [label, value] of entries) {
    const dt = document.createElement("dt"),
      dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    dl.append(dt, dd);
  }
}
function receipt(r) {
  const paid = r.status === "funded",
    held = r.status === "held";
  $("receipt").dataset.state = r.status;
  $("receiptMode").textContent =
    mode +
    " Sepolia simulation · " +
    (r.delayed ? "Delayed withdrawal" : "On-time withdrawal");
  $("receiptTitle").textContent = paid
    ? "Payroll funded"
    : held
      ? "Spending limit protected"
      : r.status === "review"
        ? "Manual review required"
        : "Funding report";
  $("receiptAmount").textContent = usd(r.after.received);
  $("outcome").textContent = paid
    ? r.swapCount
      ? "The queued claim missed the cutoff. The agent redeemed available funds and bought exactly the remaining USDC on Uniswap."
      : "Available USDC covered the full target. The agent left the WETH reserve untouched."
    : held
      ? "The exact-output quote exceeded the signed limit. The guard reverted the funding test and every reserve balance stayed intact."
      : r.status === "review"
        ? "The model's tool choice did not pass the balance and permission checks. The reserve stayed intact."
        : "The agent inspected the reserves and priced the gap. The operations wallet received no transfer.";
  const details = [
    ["Cash used", usd(paid ? r.draw.cash : 0n)],
    ["Liquid vault redeemed", usd(paid ? r.draw.liquid : 0n)],
    ["Queued vault redeemed", usd(paid ? r.draw.queued : 0n)],
    ["USDC shortfall at cutoff", usd(r.draw.gap)],
    ["WETH quoted / spent", weth(r.quote) + " / " + weth(paid ? r.quote : 0n)],
    ["Signed WETH limit", r.signed ? weth(r.cap) : "Read-only"],
  ];
  if (paid)
    details.push([
      "Late retry",
      "AlreadyFunded · recipient balance " + usd(r.final.received),
    ]);
  rows("lines", details);
  const evidence = [
    ["Anchor block", String(r.block)],
    ["Anchor hash", r.blockHash],
    ["Practice ENS name", r.name],
    ["Resolved signer", r.signer],
    ["Service endpoint", r.ensEndpoint],
    ["Practice owner", r.owner],
    ["Operations wallet", r.recipient],
    ["Mandate digest", r.mandate],
    ["Uniswap V2 pair", r.pair],
    ["Settlement pool swaps", String(r.swapCount ?? 0)],
  ];
  if (r.ensRejected)
    evidence.push(["Unrecognized signer", "Rejected in simulation"]);
  if (r.decision)
    evidence.push([
      "Model tool scores",
      r.decision.scores
        .map((s) => s.tool + " " + s.score.toFixed(2))
        .join(" · "),
    ]);
  if (r.gas) evidence.push(["Funding call gas", String(r.gas)]);
  rows("audit", evidence);
  $("block").href = "https://sepolia.etherscan.io/block/" + r.block;
  $("receipt").hidden = false;
  $("receipt").focus({ preventScroll: true });
  $("receipt").scrollIntoView({ block: "nearest" });
}
async function finish() {
  if (!run || active) return;
  const delayed =
    document.querySelector('input[name="release"]:checked').value === "delayed";
  busy(true);
  $("receipt").hidden = true;
  result = undefined;
  for (const row of $("log").querySelectorAll("[data-checkpoint]"))
    row.remove();
  status(
    mode === "Live"
      ? "Reading the cutoff balances, checking the quote and verifying the resulting receipt…"
      : "Opening the verified cutoff and receipt…",
  );
  try {
    const completed = await run.finish(delayed, (observation) =>
      infer($("brief").value.trim(), observation),
    );
    const step = (title, note) => {
      add(title, note);
      $("log").lastElementChild.dataset.checkpoint = "true";
    };
    step(
      "Read Friday’s vault balances",
      "Liquid " +
        usd(completed.current.liquid) +
        " · queued and withdrawable " +
        usd(completed.current.queued) +
        ".",
    );
    if (BigInt(completed.draw.gap) > 0n)
      step(
        "Price the remaining gap",
        "Uniswap quoted " +
          weth(completed.quote) +
          " for exactly " +
          usd(completed.draw.gap) +
          ".",
      );
    if (completed.decision)
      step(
        "FLAN-T5 chose the next tool",
        completed.decision.tool +
          " · checked against the signed mandate and current balances.",
      );
    step(
      completed.status === "funded"
        ? "Reconcile the operations wallet"
        : "Keep the reserve intact",
      "Verified recipient balance " +
        usd(completed.after.received) +
        (completed.duplicateRejected
          ? ". Repeating the signed draw was rejected."
          : "."),
    );
    result = completed;
    receipt(result);
    showMode(mode + " · " + result.status);
    status(
      result.status === "funded"
        ? "Receipt verified. The duplicate funding attempt was rejected."
        : result.status === "held"
          ? "The budget guard held the entire transfer."
          : result.status === "review"
            ? "The model requested manual review. No reserves moved."
            : "Read-only review complete.",
    );
  } catch (error) {
    showMode("Check interrupted");
    status(
      (error.shortMessage || error.message) +
        " Retry this checkpoint or open a recorded run.",
    );
  } finally {
    busy(false);
  }
}
for (const button of document.querySelectorAll("[data-preset]"))
  button.onclick = () => preset(button.dataset.preset);
$("mandateForm").onsubmit = (e) => {
  e.preventDefault();
  start(false);
};
$("replay").onclick = () => start(true);
$("advance").onclick = finish;
$("alternative").onclick = () => {
  const other = document.querySelector('input[name="release"]:not(:checked)');
  other.checked = true;
  finish();
};
for (const radio of document.querySelectorAll('input[name="release"]'))
  radio.onchange = () => {
    result = undefined;
    $("receipt").hidden = true;
    status("Run the funding check to test this outcome with the same mandate.");
  };
$("target").oninput = () => {
  reset();
  $("heroTarget").textContent = Number($("target").value || 0).toLocaleString(
    "en-US",
  );
};
$("cap").oninput = reset;
$("brief").oninput = () => {
  reset();
  selected = null;
  for (const b of document.querySelectorAll("[data-preset]"))
    b.setAttribute("aria-pressed", "false");
};
$("tight").onclick = () => {
  preset("fund");
  $("cap").value = "0.000000000000000001";
};
$("download").onclick = () => {
  if (!result) return;
  const content = JSON.stringify(
    { mode: mode.toLowerCase(), ...result },
    (_, v) => (typeof v === "bigint" ? String(v) : v),
    2,
  );
  const url = URL.createObjectURL(
    new Blob([content], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "reserve-" + result.block + "-" + result.status + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
