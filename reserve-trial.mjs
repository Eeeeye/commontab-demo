import {
  Contract,
  ContractFactory,
  Interface,
  TypedDataEncoder,
  Wallet,
  ZeroAddress,
  getCreateAddress,
  id,
  parseEther,
  parseUnits,
  toQuantity,
  verifyTypedData,
} from "./ethers.js";
import {
  RESOLVER,
  SEPOLIA,
  SEPOLIA_ROUTER,
  SEPOLIA_USDC,
} from "./sepolia-network.mjs?release=8d530217b1bf";
import { prepareReserveIdentity } from "./reserve-identity.mjs?release=8d530217b1bf";

const usdc = (amount) => parseUnits(String(amount), 6);
const initial = {
  cash: usdc(300),
  liquid: usdc(500),
  queued: usdc(200),
  weth: parseEther("1"),
};
const token = new Interface([
  "function approve(address,uint256)",
  "function transfer(address,uint256)",
  "function deposit() payable",
  "function balanceOf(address) view returns(uint256)",
]);
const mandateTypes = {
  Mandate: [
    { name: "runId", type: "bytes32" },
    { name: "recipient", type: "address" },
    { name: "target", type: "uint256" },
    { name: "wethCap", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};
const drawTypes = {
  Draw: [
    { name: "mandate", type: "bytes32" },
    { name: "liquid", type: "uint256" },
    { name: "queued", type: "uint256" },
  ],
};
const min = (a, b) => (a < b ? a : b);
function check(ok, message) {
  if (!ok) throw Error(message);
}
function call(label, from, to, iface, fn, args = [], value = 0n) {
  return [
    label,
    {
      from,
      to,
      data: iface.encodeFunctionData(fn, args),
      value: toQuantity(value),
      gas: toQuantity(3_500_000),
    },
  ];
}
async function creation(label, owner, artifact, args) {
  const factory = new ContractFactory(artifact.abi, artifact.bytecode);
  return [
    label,
    {
      from: owner,
      data: (await factory.getDeployTransaction(...args)).data,
      gas: toQuantity(16_700_000),
    },
  ];
}

// Numerical decisions always consume decoded contract reads, including timed availability.
export function planDraw(target, balances) {
  const cash = min(target, balances.cash);
  const liquid = min(target - cash, balances.liquid);
  const queued = min(target - cash - liquid, balances.queued);
  return { cash, liquid, queued, gap: target - cash - liquid - queued };
}

export async function openReserveRun(
  rpc,
  artifacts,
  { target, cap, policy, endpoint },
) {
  check(
    ["fund", "stable_only", "report"].includes(policy),
    "A funding instruction is required.",
  );
  check(
    target > 0n && target <= usdc(2000) && cap >= 0n && cap <= initial.weth,
    "Mandate is outside the practice range.",
  );
  const anchor = await rpc.getBlock("latest");
  check(
    anchor && Number((await rpc.getNetwork()).chainId) === SEPOLIA,
    "Sepolia network required.",
  );
  const at = { blockTag: anchor.number };
  const owner = Wallet.createRandom(),
    recipient = Wallet.createRandom().address;
  const router = new Contract(
    SEPOLIA_ROUTER,
    [
      "function WETH() view returns(address)",
      "function factory() view returns(address)",
      "function getAmountsIn(uint256,address[]) view returns(uint256[])",
      "function swapETHForExactTokens(uint256,address[],address,uint256) payable returns(uint256[])",
    ],
    rpc,
  );
  const [identity, wrapped, factory] = await Promise.all([
    prepareReserveIdentity(rpc, at, endpoint, call),
    router.WETH(at),
    router.factory(at),
  ]);
  const ownerAddr = owner.address,
    path = [wrapped, SEPOLIA_USDC];
  const totalSeed = initial.cash + initial.liquid + initial.queued;
  const [[seedQuote], pair] = await Promise.all([
    router.getAmountsIn(totalSeed, path, at),
    new Contract(
      factory,
      ["function getPair(address,address) view returns(address)"],
      rpc,
    ).getPair(...path, at),
  ]);
  check(pair !== ZeroAddress, "The practice pool does not exist.");
  const seedValue = seedQuote + seedQuote / 10n + 1n;
  const t0 = anchor.timestamp + 12,
    registered = t0 + identity.age + 24;
  const expectedRelease = registered + 3600,
    cutoff = expectedRelease + 3600,
    late = cutoff + 86400;
  // Deploy before this fresh owner sends any other simulated calls.
  const [liquid, queued, desk] = [0, 1, 2].map((nonce) =>
    getCreateAddress({ from: ownerAddr, nonce }),
  );
  const vault = new Interface(artifacts.vault.abi),
    reserve = new Interface(artifacts.desk.abi);
  const contracts = await Promise.all([
    creation("deploy liquid vault", ownerAddr, artifacts.vault, [
      SEPOLIA_USDC,
      0,
    ]),
    creation("deploy queued vault", ownerAddr, artifacts.vault, [
      SEPOLIA_USDC,
      expectedRelease,
    ]),
    creation("deploy reserve", ownerAddr, artifacts.desk, [
      SEPOLIA_USDC,
      wrapped,
      SEPOLIA_ROUTER,
      liquid,
      queued,
      RESOLVER,
      identity.wire,
      identity.node,
    ]),
  ]);
  const domain = {
    name: "CommonTab Reserve",
    version: "1",
    chainId: SEPOLIA,
    verifyingContract: desk,
  };
  const mandate = {
    runId: id(identity.name),
    recipient,
    target,
    wethCap: policy === "fund" ? cap : 0n,
    deadline: cutoff + 1800,
  };
  const digest = TypedDataEncoder.hash(domain, mandateTypes, mandate);
  const ownerSig =
    policy === "report"
      ? null
      : await owner.signTypedData(domain, mandateTypes, mandate);
  if (ownerSig)
    check(
      verifyTypedData(domain, mandateTypes, mandate, ownerSig) === ownerAddr,
      "Mandate signature mismatch.",
    );
  const setup = [
    ...identity.register,
    call(
      "seed practice USDC",
      ownerAddr,
      SEPOLIA_ROUTER,
      router.interface,
      "swapETHForExactTokens",
      [totalSeed, path, ownerAddr, cutoff],
      seedValue,
    ),
    call("fund cash", ownerAddr, SEPOLIA_USDC, token, "transfer", [
      desk,
      initial.cash,
    ]),
    ...[
      [liquid, initial.liquid],
      [queued, initial.queued],
    ].flatMap(([address, amount], i) => [
      call("approve vault " + i, ownerAddr, SEPOLIA_USDC, token, "approve", [
        address,
        amount,
      ]),
      call("deposit into vault " + i, ownerAddr, address, vault, "deposit", [
        amount,
        desk,
      ]),
    ]),
    call(
      "wrap practice ETH",
      ownerAddr,
      wrapped,
      token,
      "deposit",
      [],
      initial.weth,
    ),
    call("fund WETH reserve", ownerAddr, wrapped, token, "transfer", [
      desk,
      initial.weth,
    ]),
  ];
  function reads() {
    return [
      call("cash", ownerAddr, SEPOLIA_USDC, token, "balanceOf", [desk]),
      call("liquid", ownerAddr, liquid, vault, "maxWithdraw", [desk]),
      call("queued", ownerAddr, queued, vault, "maxWithdraw", [desk]),
      call("claim", ownerAddr, queued, vault, "credit", [desk]),
      call("release", ownerAddr, queued, vault, "releaseAt"),
      call("weth", ownerAddr, wrapped, token, "balanceOf", [desk]),
      call("received", ownerAddr, SEPOLIA_USDC, token, "balanceOf", [
        recipient,
      ]),
      call("funded", ownerAddr, desk, reserve, "funded", [mandate.runId]),
    ];
  }
  const balances = (block) => ({
    cash: BigInt(block.cash.returnData),
    liquid: BigInt(block.liquid.returnData),
    queued: BigInt(block.queued.returnData),
    claim: BigInt(block.claim.returnData),
    release: Number(BigInt(block.release.returnData)),
    weth: BigInt(block.weth.returnData),
    received: BigInt(block.received.returnData),
    funded: BigInt(block.funded.returnData) === 1n,
  });
  const funds = Object.fromEntries(
    [ownerAddr, identity.owner, identity.signer.address].map((address) => [
      address,
      { balance: toQuantity(seedValue + parseEther("3")) },
    ]),
  );
  async function simulate(groups) {
    const pinned = await rpc.getBlock(anchor.number);
    check(
      pinned?.hash === anchor.hash,
      "The anchor block changed. Start a new trial.",
    );
    const blocks = await rpc.send("eth_simulateV1", [
      {
        validation: false,
        blockStateCalls: groups.map(([time, steps], i) => ({
          ...(i === 0 ? { stateOverrides: funds } : {}),
          blockOverrides: { time: toQuantity(time) },
          calls: steps.map(([, tx]) => tx),
        })),
      },
      toQuantity(anchor.number),
    ]);
    check(blocks.length === groups.length, "Missing simulation block.");
    return blocks.map((block, i) => {
      check(
        block.calls.length === groups[i][1].length,
        "Missing simulation call.",
      );
      return Object.fromEntries(
        groups[i][1].map(([key], j) => {
          const result = block.calls[j];
          if (
            !["fund payroll", "retry", "wrong signer"].includes(key) &&
            result.status !== "0x1"
          )
            throw Error(
              key + " failed: " + (result.error?.message || result.returnData),
            );
          return [key, result];
        }),
      );
    });
  }
  const history = [
    [t0, [...contracts, ...identity.prepare]],
    [
      registered,
      [
        ...setup,
        identity.readEndpoint,
        call("agent signer", ownerAddr, desk, reserve, "agent"),
        ...reads(),
      ],
    ],
  ];
  const opening = (await simulate(history)).at(-1);
  const ensEndpoint = identity.decodeEndpoint(opening["read funding endpoint"]);
  check(
    ensEndpoint === endpoint &&
      reserve.decodeFunctionResult(
        "agent",
        opening["agent signer"].returnData,
      )[0] === identity.signer.address,
    "The published ENS endpoint or funding signer did not resolve.",
  );
  const before = balances(opening);
  check(
    before.cash === initial.cash &&
      before.liquid === initial.liquid &&
      before.queued === 0n &&
      before.claim === initial.queued &&
      before.weth === initial.weth &&
      before.received === 0n &&
      !before.funded,
    "Unexpected opening ledger.",
  );
  const evidence = {
    block: anchor.number,
    blockHash: anchor.hash,
    name: identity.name,
    signer: identity.signer.address,
    ensEndpoint,
    recipient,
    owner: ownerAddr,
    desk,
    pair,
    target,
    cap: mandate.wethCap,
    mandate: digest,
    signed: Boolean(ownerSig),
    expectedRelease,
    cutoff,
    deadline: mandate.deadline,
    before,
    policy,
  };
  const readReason = (tx) =>
    reserve.parseError(tx.error?.data || tx.returnData);
  return {
    evidence,
    async finish(delayed, decide) {
      const scenario = delayed
        ? [
            [
              registered + 120,
              [
                call(
                  "delay queued release",
                  ownerAddr,
                  queued,
                  vault,
                  "reschedule",
                  [late],
                ),
              ],
            ],
          ]
        : [];
      const checkpoint = [...history, ...scenario, [cutoff, reads()]];
      const current = balances((await simulate(checkpoint)).at(-1));
      const draw = planDraw(target, current);
      let quote = 0n;
      if (draw.gap) {
        const quoteCall = call(
          "quote",
          ownerAddr,
          SEPOLIA_ROUTER,
          router.interface,
          "getAmountsIn",
          [draw.gap, path],
        );
        const quoted = (
          await simulate([...checkpoint, [cutoff + 1, [quoteCall]]])
        ).at(-1);
        quote = router.interface.decodeFunctionResult(
          "getAmountsIn",
          quoted.quote.returnData,
        )[0][0];
      }
      const facts = { ...evidence, delayed, current, draw, quote };
      if (decide) {
        const expected =
          policy === "report"
            ? "report"
            : draw.gap === 0n
              ? "redeem"
              : quote <= mandate.wethCap
                ? "swap"
                : "hold";
        const observation = {
          policy,
          gap: String(draw.gap),
          available: String(target - draw.gap),
          cost: String(quote),
          cap: String(mandate.wethCap),
        };
        facts.decision = await decide(observation);
        // A model can decline or request an unsafe action. The executor will sign only
        // the single action consistent with both the observed balances and the mandate.
        if (facts.decision.tool !== expected)
          return { ...facts, status: "review", after: current };
      }
      if (policy === "report")
        return { ...facts, status: "report", after: current };
      const proposal = {
        mandate: digest,
        liquid: draw.liquid,
        queued: draw.queued,
      };
      const signature = await identity.signer.signTypedData(
        domain,
        drawTypes,
        proposal,
      );
      function execute(label, sig) {
        return call(label, ownerAddr, desk, reserve, "fund", [
          mandate,
          ownerSig,
          draw.liquid,
          draw.queued,
          sig,
        ]);
      }
      // Independently prove that the same proposal from a different key fails the ENS check.
      const otherSignature = await owner.signTypedData(
        domain,
        drawTypes,
        proposal,
      );
      const attempted = [
        execute("wrong signer", otherSignature),
        execute("fund payroll", signature),
        ...reads(),
      ];
      const execution = [...checkpoint, [cutoff + 12, attempted]];
      const out = (await simulate(execution)).at(-1),
        tx = out["fund payroll"],
        after = balances(out);
      check(
        out["wrong signer"].status === "0x0" &&
          readReason(out["wrong signer"]).name === "InvalidAgent",
        "ENS signer check failed.",
      );
      if (quote > mandate.wethCap) {
        check(tx.status === "0x0", "Budget guard did not reject the call.");
        const reason = readReason(tx);
        check(
          reason.name === "BudgetExceeded" &&
            reason.args.required === quote &&
            reason.args.cap === mandate.wethCap &&
            Object.keys(current).every((key) => after[key] === current[key]) &&
            tx.logs.length === 0,
          "Rejected draw altered the reserve.",
        );
        return {
          ...facts,
          status: "held",
          after,
          ensRejected: true,
          swapCount: 0,
        };
      }
      check(
        tx.status === "0x1",
        "Funding reverted: " + (tx.error?.message || tx.returnData),
      );
      const events = tx.logs
        .filter((x) => x.address.toLowerCase() === desk.toLowerCase())
        .map((x) => reserve.parseLog(x));
      const funded = events.filter((e) => e?.name === "Funded");
      const swapCount = tx.logs.filter(
        (x) =>
          x.address.toLowerCase() === pair.toLowerCase() &&
          x.topics[0] ===
            id("Swap(address,uint256,uint256,uint256,uint256,address)"),
      ).length;
      check(
        funded.length === 1 &&
          funded[0].args.runId === mandate.runId &&
          funded[0].args.recipient === recipient &&
          funded[0].args.target === target &&
          funded[0].args.cashUsed === draw.cash &&
          funded[0].args.liquidDraw === draw.liquid &&
          funded[0].args.queuedDraw === draw.queued &&
          funded[0].args.swapOutput === draw.gap &&
          funded[0].args.wethSpent === quote &&
          swapCount === Number(draw.gap > 0n) &&
          after.received - current.received === target &&
          after.funded &&
          current.cash - after.cash === draw.cash &&
          current.liquid - after.liquid === draw.liquid &&
          current.claim - after.claim === draw.queued &&
          current.weth - after.weth === quote,
        "Receipt and balance deltas disagree.",
      );
      const replayed = (
        await simulate([
          ...execution,
          [late + 12, [execute("retry", signature), ...reads()]],
        ])
      ).at(-1);
      const final = balances(replayed);
      check(
        replayed.retry.status === "0x0" &&
          readReason(replayed.retry).name === "AlreadyFunded" &&
          replayed.retry.logs.length === 0 &&
          final.received === after.received &&
          final.weth === after.weth &&
          final.cash === after.cash &&
          final.liquid === after.liquid &&
          final.claim === after.claim,
        "The late release changed the completed payment.",
      );
      return {
        ...facts,
        status: "funded",
        after,
        final,
        ensRejected: true,
        duplicateRejected: true,
        swapCount,
        gas: Number(BigInt(tx.gasUsed)),
        eventTopic: funded[0].topic,
      };
    },
  };
}
