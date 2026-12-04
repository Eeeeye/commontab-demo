import {
  BrowserProvider,
  Contract,
  FetchRequest,
  Interface,
  JsonRpcProvider,
  ZeroHash,
  dnsEncode,
  formatEther,
  formatUnits,
  id,
  namehash,
  toQuantity,
  verifyTypedData,
} from "./ethers.js";
import { simulatePreview } from "./sepolia-preview.mjs?release=5b62729f0bf8";
import { bindSignerPanel } from "./ens-panel.mjs?release=5b62729f0bf8";
import { bindPlanner } from "./planner-panel.mjs?release=5b62729f0bf8";
import { modelId } from "./payment-model.mjs?release=5b62729f0bf8";
import {
  domainFor,
  invoiceTypes,
  invoiceId,
  rosterFor,
  memoFor,
} from "./protocol.mjs?release=5b62729f0bf8";
import {
  SEPOLIA,
  PUBLIC_RPC,
  SEPOLIA_ROUTER,
  SEPOLIA_USDC,
  RESOLVER,
} from "./sepolia-network.mjs?release=5b62729f0bf8";

const $ = (id) => document.getElementById(id);
const revision = new URL(import.meta.url).search;
const connection = new FetchRequest(PUBLIC_RPC);
connection.timeout = 35000;
const rpc = new JsonRpcProvider(connection, SEPOLIA, {
  staticNetwork: true,
  batchMaxCount: 1,
  cacheTimeout: -1,
  pollingInterval: 2500,
});
const router = new Contract(
  SEPOLIA_ROUTER,
  [
    "function WETH() view returns(address)",
    "function getAmountsIn(uint256,address[]) view returns(uint256[])",
  ],
  rpc,
);
const formatWeth = (v) =>
  Number(formatEther(v)).toLocaleString("en-US", {
    maximumSignificantDigits: 7,
  });
const usd = (v) => formatUnits(v, 6).replace(/\.0$/, "");
function receivedUSDC(value) {
  const [whole, fraction] = formatUnits(value, 6).split(".");
  return whole + "." + fraction.padEnd(2, "0");
}
const names = ["Mina", "Theo", "You"];
const json = async (path) => {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw Error("Could not read " + path);
  return response.json();
};
let release,
  artifact,
  tab,
  sample,
  mode = "practice",
  quote = 0n,
  options = [],
  reference,
  busy = false;
function limit(upper) {
  const idx = upper
    ? options.findIndex((x) => BigInt(x.maxInput) * 100n >= quote * 105n)
    : options.findLastIndex((x) => BigInt(x.maxInput) * 100n <= quote * 96n);
  $("capSelect").selectedIndex =
    idx < 0 ? (upper ? options.length - 1 : 0) : idx;
}
function drawPeople(result) {
  const share = sample?.members[0].share || "30000000";
  $("people").replaceChildren(
    ...names.map((name, i) => {
      const row = document.createElement("div");
      row.className = "trial-person";
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.textContent = name[0];
      const label = document.createElement("div");
      const strong = document.createElement("b");
      strong.textContent = name;
      const sub = document.createElement("small");
      sub.textContent = i === 2 ? "WETH payer" : "USDC payer";
      label.append(strong, sub);
      const value = document.createElement("output");
      value.textContent =
        result?.state === "paid"
          ? i === 2
            ? formatWeth(result.debits[i].spent) + " WETH"
            : usd(result.debits[i].spent) + " USDC"
          : result?.state === "over_cap"
            ? "0 debited"
            : usd(share) + " USDC share";
      row.append(avatar, label, value);
      return row;
    }),
  );
}
function status(text, state = "") {
  $("result").textContent = text;
  $("result").dataset.state = state;
}
function lock(active) {
  busy = active;
  for (const key of [
    "lower",
    "higher",
    "run",
    "capSelect",
    "mode",
    "practice",
    "send",
  ])
    if ($(key)) $(key).disabled = active;
}
function message(e) {
  return e?.error?.message || e?.shortMessage || e?.message || String(e);
}
async function verifyName() {
  const wire = dnsEncode(release.name),
    node = namehash(release.name);
  const records = new Interface([
    "function text(bytes32,string) view returns(string)",
  ]);
  const universal = new Contract(
    RESOLVER,
    ["function resolve(bytes,bytes) view returns(bytes,address)"],
    rpc,
  );
  const [[raw], signer] = await Promise.all([
    universal.resolve(
      wire,
      records.encodeFunctionData("text", [node, "agent-endpoint[web]"]),
    ),
    tab.agentSigner(wire, node),
  ]);
  const endpoint = records.decodeFunctionResult("text", raw)[0];
  if (endpoint !== new URL("merchant.json", location.href).href.split("#")[0])
    throw Error("The published merchant card and ENS endpoint do not match.");
  const card = await json(endpoint + revision);
  if (
    card.name !== release.name ||
    card.chainId !== SEPOLIA ||
    card.signer !== signer ||
    card.settlementContract !== release.settlement ||
    card.acceptedAsset !== SEPOLIA_USDC
  )
    throw Error("The agent card disagrees with the chain.");
  const d = domainFor(SEPOLIA, release.settlement);
  for (const order of [release.replay, release.live]) {
    if (
      order.wire !== wire ||
      order.invoice.agentNode !== node ||
      invoiceId(d, order.invoice) !== order.digest ||
      rosterFor(order.members) !== order.invoice.rosterHash ||
      memoFor(order.memo) !== order.invoice.memoHash ||
      verifyTypedData(d, invoiceTypes, order.invoice, order.merchantSig) !==
        signer
    )
      throw Error("Merchant signature or group terms do not match.");
  }
  $("identityLink").href = endpoint;
  $("identityLink").hidden = false;
  return { name: card.name, signer, endpoint, coordinator: card.coordinator };
}
async function configure() {
  const liveMode = mode === "live";
  sample = mode === "practice" ? null : release[mode];
  const share = sample?.members[2].share || "30000000";
  if (mode === "replay") reference = release.receipt.block - 1;
  else if (liveMode) reference = await rpc.getBlockNumber();
  else reference = await rpc.getBlockNumber();
  if (mode === "replay") {
    // Some public nodes serve historical eth_call but prune eth_simulateV1 state.
    await rpc.send("eth_simulateV1", [
      {
        blockStateCalls: [
          {
            calls: [
              {
                to: release.settlement,
                data: tab.interface.encodeFunctionData("quoteWeth", [share]),
              },
            ],
          },
        ],
      },
      toQuantity(reference),
    ]);
  }
  const wrapped = await router.WETH();
  const [quoted] = await router.getAmountsIn(share, [wrapped, SEPOLIA_USDC], {
    blockTag: reference,
  });
  quote = quoted;
  options = sample
    ? sample.limits
    : [1, 8000, 9500, 9900, 10000, 10100, 10600, 11500, 15000].map((p) => ({
        maxInput: String((quote * BigInt(p)) / 10000n || 1n),
      }));
  $("capSelect").replaceChildren(
    ...options.map((l) => {
      const opt = document.createElement("option");
      opt.value = l.maxInput;
      opt.textContent = formatWeth(l.maxInput) + " WETH";
      return opt;
    }),
  );
  limit(true);
  $("quote").textContent = formatWeth(quote) + " WETH";
  $("share").textContent = usd(share);
  $("total").textContent = usd(sample?.invoice.total || "90000000");
  $("kind").textContent = {
    live: "Live Sepolia invoice",
    replay: "Replay a mined Sepolia payment",
    practice: "Sepolia simulation",
  }[mode];
  $("identity").textContent = sample
    ? release.name +
      " signs this invoice. Its current ENS record points to the published merchant card."
    : "This practice invoice uses a temporary ENSv2 name and disposable wallets." +
      (release.active
        ? " The original payment was signed by " +
          release.name +
          ". Its current ENS records and signatures have been verified."
        : " The persistent merchant name is awaiting deployment.");
  $("block").textContent = "Block " + reference.toLocaleString("en-US");
  $("summary").textContent = "Two USDC shares and one WETH share";
  $("third").className = "";
  for (const key of ["debits", "swaps", "received"]) $(key).textContent = "—";
  $("send").hidden = true;
  $("liveActions").hidden = !release.active;
  if (release.active)
    $("proof").href = "https://sepolia.etherscan.io/tx/" + release.receipt.hash;
  $("mode").textContent = liveMode
    ? "Return to the 90 USDC trial"
    : "Open the live 0.90 USDC invoice";
  if ($("practice"))
    $("practice").textContent =
      mode === "practice"
        ? "Replay the mined 90 USDC payment"
        : "Try with fresh practice wallets";
  $("relayNote").textContent = liveMode
    ? "Three project test wallets cover the shares. A volunteer relayer pays only Sepolia testnet gas."
    : "";
  status(
    {
      replay:
        "No wallet needed. Try a lower spending limit, then a higher one to replay the group payment.",
      practice:
        "Try the whole payment in a read-only simulation. It creates temporary ENS records and uses the public Sepolia pool.",
      live: "Simulate this signed invoice first. After a successful trial, a Sepolia wallet can relay it once.",
    }[mode],
  );
  drawPeople();
  lock(false);
}
function argsFor(order, limit) {
  return [
    order.invoice,
    order.wire,
    order.merchantSig,
    order.members.map((m) => m.address),
    order.members.map((m) => m.share),
    [...order.fixed, limit],
  ];
}
async function trialOnDeployment(selected) {
  const liveMode = mode === "live";
  const pack = tab.interface,
    call = {
      to: release.settlement,
      data: pack.encodeFunctionData("settle", argsFor(sample, selected)),
      gas: toQuantity(3500000),
    };
  const block = liveMode ? await rpc.getBlockNumber() : reference;
  if (
    liveMode &&
    (await tab.paid(await tab.orderKey(sample.invoice))) !== ZeroHash
  )
    throw Error(
      "This live invoice was already paid. The 90 USDC replay remains available.",
    );
  const [batch] = await rpc.send("eth_simulateV1", [
    { validation: false, blockStateCalls: [{ calls: [call] }] },
    toQuantity(block),
  ]);
  const r = batch.calls[0];
  if (r.status !== "0x1") {
    const err = pack.parseError(r.error?.data || r.returnData);
    if (err?.name !== "OverBudget")
      throw Error(err?.name || r.error?.message || "Settlement rejected.");
    if (r.logs?.length) throw Error("Unexpected transfer in a reverted trial.");
    return {
      state: "over_cap",
      cost: String(err.args.required),
      paidUSDC: "0.00",
      swaps: 0,
      debits: [],
      baseBlock: block,
    };
  }
  const events = r.logs
    .filter((l) => l.address.toLowerCase() === release.settlement.toLowerCase())
    .map((l) => pack.parseLog(l));
  const paid = events.find((e) => e?.name === "InvoicePaid");
  const contributions = events.filter((e) => e?.name === "Contribution");
  const swaps = r.logs.filter(
    (l) =>
      l.address.toLowerCase() === release.pair.toLowerCase() &&
      l.topics[0] ===
        id("Swap(address,uint256,uint256,uint256,uint256,address)"),
  ).length;
  if (
    paid?.args.invoice !== sample.digest ||
    paid.args.payee !== sample.invoice.payee ||
    paid.args.total !== BigInt(sample.invoice.total) ||
    contributions.length !== sample.members.length ||
    contributions.some(
      (event, i) =>
        event.args.payer !== sample.members[i].address ||
        event.args.share !== BigInt(sample.members[i].share),
    ) ||
    swaps !== 1
  )
    throw Error("The simulated receipt does not match the signed order.");
  const debits = contributions.map((event) => ({
    spent: String(event.args.spent),
  }));
  return {
    state: "paid",
    cost: debits[2].spent,
    paidUSDC: receivedUSDC(paid.args.total),
    swaps,
    debits,
    baseBlock: block,
  };
}
async function run() {
  if (busy) return;
  lock(true);
  $("send").hidden = true;
  status(
    "Checking all three signatures, the spending cap, and the Uniswap pool…",
  );
  try {
    const selected = options[$("capSelect").selectedIndex];
    let r;
    if (sample) {
      try {
        r = await trialOnDeployment(selected);
      } catch (error) {
        if (
          mode !== "replay" ||
          !/historical state|missing trie node|state (?:is )?(?:unavailable|not available)|pruned/i.test(
            message(error),
          )
        )
          throw error;
        await changeMode("practice");
        lock(true);
        // Carry over the visitor's exact maximum when the node loses the archive block.
        options.push({ maxInput: selected.maxInput });
        $("capSelect").add(
          new Option(
            formatWeth(selected.maxInput) + " WETH",
            selected.maxInput,
          ),
        );
        $("capSelect").selectedIndex = options.length - 1;
      }
    }
    if (!r) r = await simulatePreview(rpc, artifact, BigInt(selected.maxInput));
    $("debits").textContent = r.debits.length + " / 3";
    $("swaps").textContent = r.swaps;
    $("received").textContent = r.paidUSDC + " USDC";
    $("third").className = r.state === "paid" ? "done" : "";
    $("block").textContent = "Block " + r.baseBlock.toLocaleString("en-US");
    $("summary").textContent =
      r.state === "paid"
        ? "All three shares settled in this trial"
        : "All three wallets kept their principal";
    drawPeople(r);
    status(
      r.state === "paid"
        ? "The merchant received " +
            r.paidUSDC +
            " test USDC in this trial. Your share cost " +
            formatWeth(r.cost) +
            " WETH."
        : "The pool required " +
            formatWeth(r.cost) +
            " WETH, above the signed cap. Nobody was debited.",
      r.state,
    );
    $("send").hidden = !(mode === "live" && r.state === "paid");
  } catch (e) {
    status(message(e));
  } finally {
    lock(false);
  }
}
async function send() {
  if (mode !== "live" || !window.ethereum) {
    status("Open this page in a Sepolia wallet-enabled browser to relay.");
    return;
  }
  lock(true);
  try {
    const wallet = new BrowserProvider(window.ethereum);
    await wallet.send("eth_requestAccounts", []);
    if ((await wallet.getNetwork()).chainId !== BigInt(SEPOLIA))
      throw Error("Select Ethereum Sepolia in your wallet and try again.");
    const selected = options[$("capSelect").selectedIndex],
      signer = await wallet.getSigner(),
      active = tab.connect(signer);
    const args = argsFor(sample, selected);
    await active.settle.staticCall(...args);
    const tx = await active.settle(...args, { value: 0n });
    status("Waiting for the Sepolia receipt…");
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw Error("The transaction did not settle.");
    $("proof").href = "https://sepolia.etherscan.io/tx/" + receipt.hash;
    $("proof").hidden = false;
    $("send").hidden = true;
    status(
      "Payment mined. Open the transaction to inspect all three debits.",
      "paid",
    );
  } catch (e) {
    status(message(e));
  } finally {
    lock(false);
  }
}
$("run").onclick = run;
$("send").onclick = send;
for (const [key, upper] of [
  ["lower", false],
  ["higher", true],
])
  $(key).onclick = () => {
    limit(upper);
    $("send").hidden = true;
  };
$("capSelect").onchange = () => {
  $("send").hidden = true;
};
async function changeMode(next) {
  lock(true);
  mode = next;
  try {
    await configure();
  } catch (e) {
    if (next !== "replay") throw e;
    mode = "practice";
    await configure();
    status(
      "The node no longer serves that historical simulation. This trial uses fresh practice wallets at a recent Sepolia block. The original receipt is linked above.",
    );
  }
}
function switchMode(next) {
  changeMode(next).catch((e) => {
    status(message(e));
    lock(false);
    $("run").disabled = true;
  });
}
$("mode").onclick = () => switchMode(mode === "live" ? "practice" : "live");
$("practice")?.addEventListener("click", () =>
  switchMode(mode === "practice" ? "replay" : "practice"),
);
bindSignerPanel(rpc, () => artifact || json("./CommonTab.json"));

async function init() {
  lock(true);
  [release, artifact] = await Promise.all([
    json("./site.json" + revision),
    json("./CommonTab.json"),
  ]);
  if (release.active) {
    $("proof").href = "https://sepolia.etherscan.io/tx/" + release.receipt.hash;
    $("proof").hidden = false;
    for (const [key, type, value] of [
      ["registration", "tx", release.registration],
      ["contract", "address", release.settlement],
    ]) {
      const link = $(key);
      if (link && value) {
        link.href = "https://sepolia.etherscan.io/" + type + "/" + value;
        link.hidden = false;
      }
    }
  }
  if (Number(BigInt(await rpc.send("eth_chainId", []))) !== SEPOLIA)
    throw Error("Unexpected network.");
  if (release.active) {
    tab = new Contract(release.settlement, artifact.abi, rpc);
    await verifyName();
    bindPlanner(rpc, artifact, async () => {
      const merchant = await verifyName();
      if (
        merchant.coordinator?.model !== modelId ||
        merchant.coordinator?.entryPoint !==
          new URL("./#payment-agent", location.href).href
      ) {
        throw Error(
          "The ENS-discovered merchant card does not identify this payment agent.",
        );
      }
      return merchant;
    });
  }
  await changeMode("practice");
}
init().catch((e) => {
  status("Could not open the desk. " + message(e));
  $("run").textContent = "Retry connection";
  $("run").disabled = false;
  $("run").onclick = () => location.reload();
});
