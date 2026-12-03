import {
  Contract,
  ContractFactory,
  Interface,
  Wallet,
  ZeroAddress,
  ZeroHash,
  dnsEncode,
  getCreateAddress,
  hexlify,
  id,
  namehash,
  parseEther,
  parseUnits,
  randomBytes,
  toQuantity,
} from "ethers";
import {
  domainFor,
  invoiceId,
  invoiceTypes,
  memoFor,
  pledgeFor,
  pledgeTypes,
  rosterFor,
} from "./protocol.mjs";

import {
  SEPOLIA,
  RESOLVER,
  SEPOLIA_ROUTER,
  SEPOLIA_USDC,
  registrarAddress,
  factoryAddress,
  resolverImplementation,
  ensFeeToken,
} from "./sepolia-network.mjs";
function equal(actual, expected, description = "Unexpected Sepolia result") {
  if (actual !== expected) throw Error(description);
}
// Runs on the RPC's isolated state. Keys exist only in memory for this request.
export async function simulatePreview(
  rpc,
  contractArtifact,
  maxWeth = parseEther("0.5"),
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
      "function swapETHForExactTokens(uint256,address[],address,uint256) payable returns(uint256[])",
    ],
    rpc,
  );
  const swap = id("Swap(address,uint256,uint256,uint256,uint256,address)");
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
    rpc.getBlock("safe"),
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
    [
      "acquire test USDC",
      call(
        owner.address,
        SEPOLIA_ROUTER,
        router.interface,
        "swapETHForExactTokens",
        [
          parseUnits("60", 6),
          [wrapped, SEPOLIA_USDC],
          owner.address,
          invoice.deadline,
        ],
        parseEther("1"),
      ),
    ],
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
    [
      "settle",
      call(owner.address, settlement, tab, "settle", [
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
  ];
  const accountFunds = Object.fromEntries(
    [owner, deployer, ...wallets].map((w) => [
      w.address,
      { balance: toQuantity(parseEther("5")) },
    ]),
  );
  const simulation = await rpc.send("eth_simulateV1", [
    {
      validation: false,
      blockStateCalls: [
        {
          stateOverrides: accountFunds,
          blockOverrides: { time: toQuantity(anchor.timestamp + 12) },
          calls: prep.map((s) => s[1]),
        },
        {
          blockOverrides: {
            time: toQuantity(anchor.timestamp + Number(age) + 36),
          },
          calls: execution.map((s) => s[1]),
        },
      ],
    },
    toQuantity(anchor.number),
  ]);
  const observed = {};
  for (const [i, steps] of [prep, execution].entries()) {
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
  }
  const [data] = universal.decodeFunctionResult(
    "resolve",
    observed["read endpoint"].returnData,
  );
  equal(records.decodeFunctionResult("text", data)[0], endpoint);
  equal(
    tab.decodeFunctionResult(
      "agentSigner",
      observed["verify onchain signer"].returnData,
    )[0],
    merchant.address,
  );
  if (observed.settle.status === "0x0") {
    const raw = observed.settle.error?.data || observed.settle.returnData;
    const reason = typeof raw === "string" ? tab.parseError(raw) : null;
    if (reason?.name !== "OverBudget")
      throw Error("Settlement failed outside the signed budget check.");
    equal(
      tokens.decodeFunctionResult(
        "balanceOf",
        observed["read payout"].returnData,
      )[0],
      0n,
    );
    equal(observed.settle.logs.length, 0);
    return {
      state: "over_cap",
      baseBlock: anchor.number,
      registeredInSimulation: name,
      ensSignerVerified: true,
      cost: String(reason.args.required),
      cap: String(maxWeth),
      swaps: 0,
      paidUSDC: "0.00",
      debits: [],
    };
  }
  equal(
    tokens.decodeFunctionResult(
      "balanceOf",
      observed["read payout"].returnData,
    )[0],
    BigInt(invoice.total),
  );
  const logs = observed.settle.logs,
    events = logs
      .filter((l) => l.address.toLowerCase() === settlement.toLowerCase())
      .map((l) => tab.parseLog(l));
  equal(events.filter((e) => e?.name === "Contribution").length, 3);
  equal(events.find((e) => e?.name === "InvoicePaid").args.invoice, digest);
  equal(
    logs.filter(
      (l) =>
        l.address.toLowerCase() === pair.toLowerCase() && l.topics[0] === swap,
    ).length,
    1,
  );
  const debits = events
    .filter((e) => e?.name === "Contribution")
    .map((e) => ({
      payer: e.args.payer,
      token: e.args.token,
      spent: String(e.args.spent),
    }));
  return {
    state: "paid",
    baseBlock: anchor.number,
    registeredInSimulation: name,
    ensSignerVerified: true,
    endpointVerified: true,
    agentAddressChangeRejected: true,
    pool: pair,
    swaps: 1,
    paidUSDC: "90.00",
    cost: debits[2].spent,
    cap: String(maxWeth),
    debits,
    settlementGas: Number(BigInt(observed.settle.gasUsed)),
  };
}
