import {
  Contract,
  ContractFactory,
  Interface,
  Wallet,
  ZeroAddress,
  ZeroHash,
  dnsEncode,
  formatUnits,
  getCreateAddress,
  hexlify,
  id,
  keccak256,
  namehash,
  parseEther,
  parseUnits,
  randomBytes,
  toQuantity,
} from "./ethers.js";
import {
  domainFor,
  invoiceId,
  invoiceTypes,
  memoFor,
  pledgeFor,
  pledgeTypes,
  rosterFor,
} from "./protocol.mjs?release=8d530217b1bf";

import {
  SEPOLIA,
  RESOLVER,
  SEPOLIA_ROUTER,
  SEPOLIA_USDC,
  registrarAddress,
  factoryAddress,
  resolverImplementation,
  ensFeeToken,
} from "./sepolia-network.mjs?release=8d530217b1bf";
function equal(actual, expected, description = "Unexpected Sepolia result") {
  if (actual !== expected) throw Error(description);
}
// The returned plan contains public calldata only. All four signers can leave here.
export async function preparePreview(
  rpc,
  contractArtifact,
  maxWeth = parseEther("0.5"),
  watchMarket = false,
) {
  const registrar = new Contract(
    registrarAddress,
    [
      "function makeCommitment(string,address,bytes32,address,address,uint64,bytes32) view returns(bytes32)",
      "function MIN_COMMITMENT_AGE() view returns(uint64)",
      "function getRegisterPrice(string,uint64,address) view returns(uint256,uint256)",
      "function commit(bytes32)",
      "function register(string,address,bytes32,address,address,uint64,address,bytes32)",
    ],
    rpc,
  );
  const records = new Interface([
    "function initialize((address account,uint256 roleBitmap)[] grants,bytes[] calls)",
    "function setAddress(bytes,uint256,bytes)",
    "function setText(bytes,string,string)",
    "function addr(bytes32) view returns(address)",
    "function text(bytes32,string) view returns(string)",
  ]);
  const resolverFactory = new Contract(
    factoryAddress,
    [
      "function deployProxy(address implementation,uint256 salt,bytes data) returns(address)",
      "function predictProxyAddress(address deployer,uint256 salt) view returns(address)",
    ],
    rpc,
  );
  const universal = new Interface([
    "function resolve(bytes,bytes) view returns(bytes,address)",
  ]);
  const tokens = new Interface([
    "function mint(address,uint256)",
    "function approve(address,uint256)",
    "function deposit() payable",
    "function transfer(address,uint256)",
    "function balanceOf(address) view returns(uint256)",
  ]);
  const router = new Contract(
    SEPOLIA_ROUTER,
    [
      "function WETH() view returns(address)",
      "function factory() view returns(address)",
      "function getAmountsIn(uint256,address[]) view returns(uint256[])",
      "function swapETHForExactTokens(uint256,address[],address,uint256) payable returns(uint256[])",
      "function swapExactTokensForTokens(uint256,uint256,address[],address,uint256) returns(uint256[])",
    ],
    rpc,
  );
  const call = (from, to, iface, fn, args, value = 0n) => ({
    from,
    to,
    data: iface.encodeFunctionData(fn, args),
    value: toQuantity(value),
    gas: "0x3d0900",
  });

  equal(BigInt(await rpc.send("eth_chainId", [])), BigInt(SEPOLIA));
  const owner = Wallet.createRandom(),
    merchant = Wallet.createRandom(),
    deployer = Wallet.createRandom();
  const payee = Wallet.createRandom().address,
    wallets = Array.from({ length: 3 }, () => Wallet.createRandom());
  const label = "commontab" + hexlify(randomBytes(6)).slice(2);
  const name = label + ".eth",
    node = namehash(name),
    wire = dnsEncode(name),
    secret = hexlify(randomBytes(32));
  const duration = 365 * 86400,
    endpoint = "https://commontab.example/merchant";
  const salt = BigInt(secret);
  const recordResolver = await resolverFactory.predictProxyAddress(
    owner.address,
    salt,
  );
  const setAddressRole = 1n,
    setTextRole = 1n << 4n;
  const initialRoles = records.encodeFunctionData("initialize", [
    [
      [owner.address, setAddressRole],
      [merchant.address, setTextRole],
    ],
    [],
  ]);
  const [anchor, wrapped, factory, age, fee, commitment] = await Promise.all([
    rpc.getBlock("latest"),
    router.WETH(),
    router.factory(),
    registrar.MIN_COMMITMENT_AGE(),
    registrar.getRegisterPrice(label, duration, ensFeeToken),
    registrar.makeCommitment(
      label,
      owner.address,
      secret,
      ZeroAddress,
      recordResolver,
      duration,
      ZeroHash,
    ),
  ]);
  const pair = await new Contract(
    factory,
    ["function getPair(address,address) view returns(address)"],
    rpc,
  ).getPair(wrapped, SEPOLIA_USDC);
  if (pair === ZeroAddress) throw Error("No Uniswap pool was found.");
  const { abi, bytecode } = contractArtifact,
    tab = new Interface(abi);
  const settlement = getCreateAddress({ from: deployer.address, nonce: 0 });
  const creation = await new ContractFactory(
    abi,
    bytecode,
  ).getDeployTransaction(SEPOLIA_USDC, wrapped, SEPOLIA_ROUTER, RESOLVER);
  const members = wallets.map((w) => ({
    address: w.address,
    share: "30000000",
  }));
  const invoice = {
    orderId: id(name),
    agentNode: node,
    payee,
    total: "90000000",
    deadline: anchor.timestamp + 7200,
    rosterHash: rosterFor(members),
    memoHash: memoFor("Design sprint deposit"),
  };
  const domain = domainFor(SEPOLIA, settlement),
    digest = invoiceId(domain, invoice);
  const stableFunding = parseUnits("60", 6);
  const wethShare = BigInt(members[2].share);
  let marketAmount = 0n;
  const atAnchor = { blockTag: anchor.number };
  if (watchMarket) {
    const pool = new Contract(
      pair,
      [
        "function token0() view returns(address)",
        "function getReserves() view returns(uint112,uint112,uint32)",
      ],
      rpc,
    );
    const [first, reserves] = await Promise.all([
      pool.token0(atAnchor),
      pool.getReserves(atAnchor),
    ]);
    const stableReserve =
      reserves[first.toLowerCase() === SEPOLIA_USDC.toLowerCase() ? 0 : 1];
    marketAmount = (stableReserve - stableFunding - wethShare) / 20n;
    if (marketAmount <= 0n)
      throw Error(
        "The pool has too little test liquidity for the agent trial.",
      );
  }
  const buyAmount = stableFunding + marketAmount;
  const outPath = [wrapped, SEPOLIA_USDC];
  const [fundingCost] = await router.getAmountsIn(buyAmount, outPath, atAnchor);
  const fundingValue = fundingCost + fundingCost / 10n + 1n;
  const buy = call(
    owner.address,
    SEPOLIA_ROUTER,
    router.interface,
    "swapETHForExactTokens",
    [buyAmount, outPath, owner.address, invoice.deadline],
    fundingValue,
  );
  const ownerFunds = { balance: toQuantity(fundingValue + parseEther("5")) };
  const market = [];
  if (watchMarket || maxWeth === null) {
    const quote = call(
      deployer.address,
      SEPOLIA_ROUTER,
      router.interface,
      "getAmountsIn",
      [wethShare, outPath],
    );
    if (watchMarket)
      market.push(
        [
          "approve market trade",
          call(owner.address, SEPOLIA_USDC, tokens, "approve", [
            SEPOLIA_ROUTER,
            marketAmount,
          ]),
        ],
        [
          "market trade",
          call(
            owner.address,
            SEPOLIA_ROUTER,
            router.interface,
            "swapExactTokensForTokens",
            [
              marketAmount,
              1n,
              [SEPOLIA_USDC, wrapped],
              owner.address,
              invoice.deadline,
            ],
          ),
        ],
        ["updated quote", quote],
      );
    // Measure after funding so the cap reflects the pool the payers will use.
    const [prices] = await rpc.send("eth_simulateV1", [
      {
        blockStateCalls: [
          {
            stateOverrides: { [owner.address]: ownerFunds },
            calls: [buy, quote, ...market.map(([, tx]) => tx)],
          },
        ],
      },
      toQuantity(anchor.number),
    ]);
    if (prices.calls.some((tx) => tx.status !== "0x1"))
      throw Error("Could not read the practice pool quote.");
    const price = (tx) =>
      router.interface.decodeFunctionResult(
        "getAmountsIn",
        tx.returnData,
      )[0][0];
    const high = price(prices.calls[1]);
    if (watchMarket) {
      const low = price(prices.calls.at(-1));
      maxWeth = (low + high) / 2n;
      if (!(low <= maxWeth && maxWeth < high))
        throw Error("The market move did not cross a spending limit.");
    } else {
      maxWeth = high + high / 10n + 1n;
    }
  }
  const merchantSig = await merchant.signTypedData(
    domain,
    invoiceTypes,
    invoice,
  );
  const pledges = await Promise.all(
    wallets.map(async (w, i) => {
      const token = i < 2 ? SEPOLIA_USDC : wrapped,
        maxInput = i < 2 ? members[i].share : maxWeth;
      const pledge = pledgeFor(digest, members[i], token, maxInput, 0);
      return {
        token,
        maxInput,
        revision: 0,
        signature: await w.signTypedData(domain, pledgeTypes, pledge),
      };
    }),
  );
  const cost = fee[0] + fee[1];
  const prep = [
    [
      "deploy permissioned resolver",
      call(
        owner.address,
        factoryAddress,
        resolverFactory.interface,
        "deployProxy",
        [resolverImplementation, salt, initialRoles],
      ),
    ],
    [
      "fund ENS registration",
      call(owner.address, ensFeeToken, tokens, "mint", [owner.address, cost]),
    ],
    [
      "approve registration",
      call(owner.address, ensFeeToken, tokens, "approve", [
        registrarAddress,
        cost,
      ]),
    ],
    [
      "commit name",
      call(owner.address, registrarAddress, registrar.interface, "commit", [
        commitment,
      ]),
    ],
    [
      "deploy CommonTab",
      {
        from: deployer.address,
        data: creation.data,
        gas: toQuantity(16_700_000),
      },
    ],
  ];
  const execution = [
    [
      "register name",
      call(owner.address, registrarAddress, registrar.interface, "register", [
        label,
        owner.address,
        secret,
        ZeroAddress,
        recordResolver,
        duration,
        ensFeeToken,
        ZeroHash,
      ]),
    ],
    [
      "set agent signer",
      call(owner.address, recordResolver, records, "setAddress", [
        wire,
        60,
        merchant.address,
      ]),
    ],
    [
      "set agent endpoint",
      call(merchant.address, recordResolver, records, "setText", [
        wire,
        "agent-endpoint[web]",
        endpoint,
      ]),
    ],
    [
      "refuse agent signer change",
      call(merchant.address, recordResolver, records, "setAddress", [
        wire,
        60,
        owner.address,
      ]),
    ],
    [
      "read endpoint",
      call(owner.address, RESOLVER, universal, "resolve", [
        wire,
        records.encodeFunctionData("text", [node, "agent-endpoint[web]"]),
      ]),
    ],
    [
      "verify onchain signer",
      call(owner.address, settlement, tab, "agentSigner", [wire, node]),
    ],
    ["acquire test USDC", buy],
    ...wallets.slice(0, 2).flatMap((w, i) => [
      [
        "fund payer " + i,
        call(owner.address, SEPOLIA_USDC, tokens, "transfer", [
          w.address,
          members[i].share,
        ]),
      ],
      [
        "approve payer " + i,
        call(w.address, SEPOLIA_USDC, tokens, "approve", [
          settlement,
          members[i].share,
        ]),
      ],
    ]),
    [
      "wrap test ETH",
      call(
        wallets[2].address,
        wrapped,
        tokens,
        "deposit",
        [],
        pledges[2].maxInput,
      ),
    ],
    [
      "approve WETH",
      call(wallets[2].address, wrapped, tokens, "approve", [
        settlement,
        pledges[2].maxInput,
      ]),
    ],
  ];
  const settlementChecks = [
    [
      "settle",
      call(deployer.address, settlement, tab, "settle", [
        invoice,
        wire,
        merchantSig,
        members.map((m) => m.address),
        members.map((m) => m.share),
        pledges,
      ]),
    ],
    [
      "read payout",
      call(owner.address, SEPOLIA_USDC, tokens, "balanceOf", [payee]),
    ],
    ...members.map((member, i) => [
      "balance " + i,
      call(
        deployer.address,
        i === 2 ? wrapped : SEPOLIA_USDC,
        tokens,
        "balanceOf",
        [member.address],
      ),
    ]),
  ];
  const accountFunds = Object.fromEntries(
    [owner, deployer, ...wallets].map((w) => [
      w.address,
      { balance: toQuantity(parseEther("5")) },
    ]),
  );
  accountFunds[owner.address] = ownerFunds;
  accountFunds[wallets[2].address].balance = toQuantity(
    BigInt(maxWeth) + parseEther("5"),
  );
  return {
    baseBlock: anchor.number,
    baseHash: anchor.hash,
    time: anchor.timestamp,
    registrationTime: anchor.timestamp + Number(age) + 36,
    accountFunds,
    prep,
    execution,
    settlementChecks,
    market,
    name,
    endpoint,
    signer: merchant.address,
    nameOwner: owner.address,
    recordResolver,
    payee,
    settlement,
    pair,
    members,
    total: invoice.total,
    digest,
    cap: String(maxWeth),
    authorization: keccak256(settlementChecks[0][1].data),
  };
}

export async function simulateBlocks(rpc, plan, groups) {
  const anchor = await rpc.getBlock(plan.baseBlock);
  if (anchor?.hash !== plan.baseHash)
    throw Error("The original Sepolia block changed. Start a new trial.");
  equal(
    keccak256(plan.settlementChecks[0][1].data),
    plan.authorization,
    "The original signed calldata changed.",
  );
  const simulation = await rpc.send("eth_simulateV1", [
    {
      validation: false,
      blockStateCalls: groups.map((steps, i) => ({
        ...(i === 0 ? { stateOverrides: plan.accountFunds } : {}),
        blockOverrides: {
          time: toQuantity(
            i === 0 ? plan.time + 12 : plan.registrationTime + (i - 1) * 12,
          ),
        },
        calls: steps.map(([, tx]) => tx),
      })),
    },
    toQuantity(plan.baseBlock),
  ]);
  equal(simulation.length, groups.length, "Missing simulated Sepolia block.");
  return groups.map((steps, i) => {
    const observed = {};
    equal(simulation[i].calls.length, steps.length);
    steps.forEach(([step], j) => {
      const result = simulation[i].calls[j];
      equal(
        result.status,
        step === "refuse agent signer change" ||
          (step === "settle" && result.status === "0x0")
          ? "0x0"
          : "0x1",
        step +
          " failed at simulated gas " +
          Number(BigInt(result.gasUsed)) +
          ": " +
          JSON.stringify(result.error || result.returnData),
      );
      observed[step] = result;
    });
    return observed;
  });
}

export function verifyMerchantRecords(tab, plan, opened) {
  const universal = new Interface([
    "function resolve(bytes,bytes) view returns(bytes,address)",
  ]);
  const records = new Interface([
    "function text(bytes32,string) view returns(string)",
  ]);
  const [data] = universal.decodeFunctionResult(
    "resolve",
    opened["read endpoint"].returnData,
  );
  equal(records.decodeFunctionResult("text", data)[0], plan.endpoint);
  equal(
    tab.decodeFunctionResult(
      "agentSigner",
      opened["verify onchain signer"].returnData,
    )[0],
    plan.signer,
  );
}

const stable = new Interface([
  "function balanceOf(address) view returns(uint256)",
]);
const amountAt = (block, step) =>
  stable.decodeFunctionResult("balanceOf", block[step].returnData)[0];

export function verifyNoDebits(plan, observed) {
  equal(amountAt(observed, "read payout"), 0n);
  equal(observed.settle.logs.length, 0);
  plan.members.forEach((m, i) =>
    equal(
      amountAt(observed, "balance " + i),
      BigInt(i === 2 ? plan.cap : m.share),
    ),
  );
}

export async function executePreview(
  rpc,
  contractArtifact,
  plan,
  phase = "initial",
) {
  const { prep, execution, settlementChecks, market } = plan;
  const tab = new Interface(contractArtifact.abi);
  const groups = [prep, [...execution, ...settlementChecks]];
  if (phase !== "initial") groups.push(market);
  if (phase === "settle") groups.push(settlementChecks);
  const results = await simulateBlocks(rpc, plan, groups);
  const opened = results[1];
  verifyMerchantRecords(tab, plan, opened);
  const facts = {
    baseBlock: plan.baseBlock,
    registeredInSimulation: plan.name,
    ensSignerVerified: true,
    digest: plan.digest,
    authorization: plan.authorization,
    cap: plan.cap,
  };
  let waiting;
  if (opened.settle.status === "0x0") {
    const raw = opened.settle.error?.data || opened.settle.returnData;
    const reason = typeof raw === "string" ? tab.parseError(raw) : null;
    if (reason?.name !== "OverBudget")
      throw Error("Settlement failed outside the signed budget check.");
    equal(reason.args.payer, plan.members[2].address);
    equal(reason.args.cap, BigInt(plan.cap));
    verifyNoDebits(plan, opened);
    waiting = {
      ...facts,
      state: "over_cap",
      cost: String(reason.args.required),
      swaps: 0,
      paidUSDC: "0.00",
      debits: [],
    };
    if (phase === "initial") return waiting;
  }
  let nextQuote;
  if (phase !== "initial") {
    if (!waiting)
      throw Error("The first quote did not leave this signed order waiting.");
    const router = new Interface([
      "function getAmountsIn(uint256,address[]) view returns(uint256[])",
    ]);
    nextQuote = router.decodeFunctionResult(
      "getAmountsIn",
      results[2]["updated quote"].returnData,
    )[0][0];
    if (phase === "quote") return { ...waiting, nextQuote: String(nextQuote) };
  }
  const observed = phase === "settle" ? results[3] : opened;
  const receipt = verifyPaidSettlement(tab, plan, observed);
  if (nextQuote !== undefined) equal(nextQuote, BigInt(receipt.cost));
  return { ...facts, ...receipt };
}

export function verifyPaidSettlement(tab, plan, observed) {
  const pairSwap = id("Swap(address,uint256,uint256,uint256,uint256,address)");
  equal(
    observed.settle.status,
    "0x1",
    "The agent could not settle under the original cap.",
  );
  equal(amountAt(observed, "read payout"), BigInt(plan.total));
  const logs = observed.settle.logs,
    events = logs
      .filter((l) => l.address.toLowerCase() === plan.settlement.toLowerCase())
      .map((l) => tab.parseLog(l));
  equal(events.filter((e) => e?.name === "Contribution").length, 3);
  const payments = events.filter((e) => e?.name === "InvoicePaid");
  equal(payments.length, 1, "Expected exactly one merchant payment.");
  const [paid] = payments;
  equal(paid?.args.invoice, plan.digest);
  equal(paid.args.payee, plan.payee);
  equal(paid.args.total, BigInt(plan.total));
  equal(
    logs.filter(
      (l) =>
        l.address.toLowerCase() === plan.pair.toLowerCase() &&
        l.topics[0] === pairSwap,
    ).length,
    1,
  );
  const debits = events
    .filter((e) => e?.name === "Contribution")
    .map((e, i) => {
      equal(e.args.invoice, plan.digest);
      equal(e.args.share, BigInt(plan.members[i].share));
      return {
        payer: e.args.payer,
        token: e.args.token,
        spent: String(e.args.spent),
      };
    });
  debits.forEach((d, i) => {
    equal(d.payer, plan.members[i].address);
    const initial = BigInt(i === 2 ? plan.cap : plan.members[i].share);
    equal(amountAt(observed, "balance " + i), initial - BigInt(d.spent));
  });
  const [units, decimals] = formatUnits(paid.args.total, 6).split(".");
  return {
    state: "paid",
    endpointVerified: true,
    agentAddressChangeRejected: true,
    pool: plan.pair,
    swaps: 1,
    paidUSDC: units + "." + decimals.padEnd(2, "0"),
    cost: debits[2].spent,
    debits,
    settlementGas: Number(BigInt(observed.settle.gasUsed)),
  };
}

export async function simulatePreview(rpc, artifact, cap) {
  return executePreview(
    rpc,
    artifact,
    await preparePreview(rpc, artifact, cap),
  );
}
