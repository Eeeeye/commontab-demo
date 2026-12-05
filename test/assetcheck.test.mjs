import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Wallet } from "ethers";
import {
  groundedOperation,
  savedExampleReading,
  noticeClaim,
  assets,
  units,
  quantity,
  validDate,
  marketAddress,
  krakenPolicy,
  marketPolicy,
  plan,
  withQuote,
  rehearse,
} from "../assetcheck/core.mjs";
import {
  bindDirectory,
  domain,
  types,
  typedValue,
  verifyDirectory,
  matchingQuote,
} from "../assetcheck/network.mjs";
const read = (name) =>
  JSON.parse(
    fs.readFileSync(new URL("../assetcheck/" + name, import.meta.url), "utf8"),
  );
const dir = read("directory.json"),
  snap = read("chain-evidence.json");
const wallet = { native: "0", bridged: "126" };
const card = {
  name: "commontab.eth",
  signer: snap.identity.signer,
  assetDirectory:
    "https://eeeeye.github.io/commontab-demo/assetcheck/directory.json",
};
const binding = bindDirectory({ ...snap.identity, name: card.name }, card);
test("authenticates the ENS-bound catalog and rejects changed records or signer", () => {
  assert.equal(verifyDirectory(dir, binding), snap.identity.signer);
  assert.throws(() =>
    verifyDirectory({ ...dir, data: { ...dir.data, chain: 1 } }, binding),
  );
  assert.throws(() =>
    verifyDirectory(dir, {
      ...binding,
      signer: Wallet.createRandom().address,
    }),
  );
  assert.throws(() =>
    verifyDirectory(dir, {
      ...binding,
      assetDirectory: "https://example.com/rules.json",
    }),
  );
});
test("deposit and withdrawal transition separately on the exact cutoff dates", () => {
  const k = (date, op) => krakenPolicy(dir.data.kraken, date, op);
  assert.ok(k("2026-11-15", "deposit").accepted.includes("bridged"));
  assert.deepEqual(k("2026-11-16", "deposit").accepted, ["native"]);
  assert.ok(k("2026-12-13", "withdraw").accepted.includes("bridged"));
  assert.deepEqual(k("2026-12-14", "withdraw").accepted, ["native"]);
  assert.equal(k("2026-11-01", "deposit").kind, "unknown");
  assert.equal(
    plan(k("2026-12-05", "withdraw"), wallet, "").status,
    "withdraw",
  );
  assert.equal(validDate("2026-02-30"), false);
});
test("the identical Polygon wallet needs a swap at Kraken and none for the observed Compound market", () => {
  const k = krakenPolicy(dir.data.kraken, "2026-12-05", "deposit");
  const p = plan(k, wallet, "100");
  const q = matchingQuote(snap, p.from, p.out, p.shortfall);
  const r = withQuote(p, q);
  assert.equal(r.status, "convert");
  assert.deepEqual(rehearse(r, wallet), {
    native: "100",
    bridged: quantity(units("126") - BigInt(q.amountIn)),
  });
  const m = plan(marketPolicy(snap.market), wallet, "100");
  assert.equal(m.status, "direct");
  assert.equal(m.out, "bridged");
});
test("partial native balance, price cap, source direction and stale amount are enforced", () => {
  const p = plan(
    { kind: "assets", accepted: ["native"] },
    { native: "40", bridged: "126" },
    "100",
  );
  assert.equal(p.shortfall, units("60"));
  const q = matchingQuote(snap, p.from, p.out, p.shortfall);
  assert.throws(() => withQuote(p, { ...q, out: "bridged" }));
  assert.throws(() => withQuote(p, { ...q, amountOut: "100000000" }));
  assert.equal(
    withQuote({ ...p, balanceIn: BigInt(q.amountIn) }, q).status,
    "short",
  );
  assert.equal(matchingQuote(snap, p.from, p.out, 1234567n), undefined);
  assert.equal(
    plan(
      { kind: "assets", accepted: ["native"] },
      { native: "100", bridged: "0" },
      "100",
    ).status,
    "direct",
  );
});
test("unsupported markets, pause flags, wrong chain links and invalid token precision are distinguished", () => {
  assert.equal(
    marketPolicy({ asset: assets.native.address, paused: true }).reason,
    "paused",
  );
  assert.equal(
    marketPolicy({ asset: "0x0000000000000000000000000000000000000000" })
      .reason,
    "asset",
  );
  assert.equal(
    marketAddress(
      "https://polygonscan.com/address/" +
        snap.market.address +
        "#readProxyContract",
    ),
    snap.market.address,
  );
  assert.equal(
    marketAddress("https://arbiscan.io/address/" + snap.market.address),
    null,
  );
  assert.throws(() => units("-1"));
  assert.throws(() => units("1e5"));
  assert.throws(() => units("10.0000001"));
  assert.equal(quantity(units("100.000001")), "100.000001");
});
test("saved router simulation matches the quoted block and both token deltas", () => {
  const q = snap.quotes[0],
    s = snap.simulation;
  assert.equal(s.block, q.block);
  assert.equal(s.amountOut, q.amountOut);
  assert.equal(
    BigInt(s.before.bridged) - BigInt(s.after.bridged),
    BigInt(s.amountIn),
  );
  assert.equal(
    BigInt(s.after.native) - BigInt(s.before.native),
    BigInt(q.amountOut),
  );
  assert.equal(s.amountIn, q.amountIn);
  assert.ok(s.swapGas > 0);
});

test("grounds operation in both the question and the retrieved passage", () => {
  const sentence = "Polygon withdrawals of USDC.e end in December.";
  assert.equal(
    groundedOperation("Can I withdraw?", sentence, "deposit"),
    "withdraw",
  );
  assert.equal(
    groundedOperation("Can I deposit?", sentence, "deposit"),
    "unknown",
  );
  assert.equal(
    groundedOperation("Can I deposit or withdraw?", sentence, "withdraw"),
    "unknown",
  );
});

test("links only unambiguous, current text claims to an identified Polygon contract", () => {
  const address = snap.market.address;
  const line =
    "The Polygon market at " +
    address +
    " accepts deposits in native USDC only.";
  assert.deepEqual(noticeClaim(line, line), {
    address: address.toLowerCase(),
    version: "native",
  });
  const future = line.replace("accepts", "may accept");
  assert.equal(noticeClaim(future, future), null);
  const two = line + " Deposits in bridged USDC are also accepted.";
  assert.equal(noticeClaim(two, line), null);
  const unrelated = "It accepts deposits in native USDC.";
  assert.equal(
    noticeClaim(
      "A token address on Polygon is " + address + ". " + unrelated,
      unrelated,
    ),
    null,
  );
});

import {
  discoverPublisher,
  evidenceReport,
  inspectDestinations,
} from "../assetcheck/inspection.mjs";
import {
  readWalletBalances,
  normalizeWalletAddress,
} from "../assetcheck/network.mjs";
const release = { dir, snap, card };
const input = {
  live: false,
  bal: wallet,
  amount: "100",
  day: "2026-12-05",
  action: "deposit",
};
const served = async (url) => (url === snap.identity.endpoint ? card : dir);

test("discovers a new ENS publisher and follows its live endpoint and signed directory location", async () => {
  const key = Wallet.createRandom();
  const name = "receipts.eth";
  const current = {
    name,
    signer: key.address,
    endpoint: "https://agent.example.org/card.json",
    block: 717,
  };
  const newCard = {
    name,
    signer: key.address,
    assetDirectory: "https://rules.example.org/polygon.json",
  };
  const signed = {
    data: dir.data,
    signature: await key.signTypedData(
      domain,
      types,
      typedValue(dir.data, newCard),
    ),
  };
  const reads = [];
  const resolve = async (query) => {
    assert.equal(query, name);
    return current;
  };
  const fetchJSON = async (url) => {
    reads.push(url);
    if (url === current.endpoint) return newCard;
    if (url === newCard.assetDirectory) return signed;
    throw Error("unexpected URL");
  };
  const proof = await discoverPublisher("Receipts.ETH", fetchJSON, resolve);
  assert.equal(proof.identity.signer, key.address);
  assert.equal(proof.identity.block, 717);
  assert.deepEqual(reads, [current.endpoint, newCard.assetDirectory]);
  await assert.rejects(
    discoverPublisher("wrong.eth", fetchJSON, async () => current),
  );
  newCard.assetDirectory = "https://elsewhere.example.org/policy.json";
  await assert.rejects(discoverPublisher(name, fetchJSON, resolve), /identity/);
});

test("a modified live cutoff or unsigned signer rotation stops the wallet before it asks Uniswap", async () => {
  const edited = structuredClone(dir);
  edited.data.kraken.deposit = "2026-12-06";
  let quotes = 0;
  const chain = {
    readIdentity: async () => snap.identity,
    readMarket: async () => snap.market,
    readQuote: async () => {
      ++quotes;
      throw Error("unexpected quote");
    },
  };
  const currentInput = { ...input, live: true };
  await assert.rejects(
    inspectDestinations(
      currentInput,
      release,
      async (url) => (url === snap.identity.endpoint ? card : edited),
      chain,
    ),
    /identity/,
  );
  await assert.rejects(
    inspectDestinations(currentInput, release, served, {
      ...chain,
      readIdentity: async () => ({
        ...snap.identity,
        signer: Wallet.createRandom().address,
      }),
    }),
    /identity/,
  );
  assert.equal(quotes, 0);
});

test("compares both destinations and isolates an invalid custom address or amount", async () => {
  const rows = await inspectDestinations(
    { ...input, custom: "bad" },
    release,
    served,
  );
  assert.equal(rows.kraken.result.status, "convert");
  assert.equal(rows.compound.result.status, "direct");
  assert.equal(rows.contract.error, "address");
  const withdrawal = await inspectDestinations(
    { ...input, amount: "", action: "withdraw" },
    release,
    served,
  );
  assert.equal(withdrawal.kraken.result.status, "withdraw");
  assert.equal(withdrawal.compound.error, "amount");
});
test("shared market and quote observations run once, with separate chain provenance", async () => {
  let names = 0,
    markets = 0,
    quotes = 0;
  const live = {
    readIdentity: async () => {
      names++;
      return snap.identity;
    },
    readMarket: async () => {
      markets++;
      return { ...snap.market, asset: assets.native.address };
    },
    readQuote: async (from, to, amount) => {
      quotes++;
      return matchingQuote(snap, from, to, amount);
    },
  };
  const rows = await inspectDestinations(
    { ...input, live: true, custom: snap.market.address, expected: "bridged" },
    release,
    served,
    live,
  );
  assert.deepEqual([names, markets, quotes], [1, 1, 1]);
  assert.equal(rows.kraken.quoteMode, "live");
  assert.equal(rows.compound.result.status, "convert");
  assert.deepEqual(rows.contract.result, {
    status: "review",
    reason: "conflict",
  });
});
test("an authoritative chain rejection blocks that route and never falls back to older quotes", async () => {
  const reject = async () => {
    throw Object.assign(Error("unsupported"), { authoritative: true });
  };
  const partial = {
    readIdentity: async () => {
      throw Error("network");
    },
    readMarket: reject,
    readQuote: reject,
  };
  const rows = await inspectDestinations(
    { ...input, live: true },
    release,
    served,
    partial,
  );
  assert.equal(rows.compound.result.reason, "unsupported");
  assert.equal(rows.kraken.result.reason, "quote");
  assert.equal(rows.kraken.idMode, "recorded");
  await assert.rejects(
    inspectDestinations({ ...input, live: true }, release, served, {
      ...partial,
      readIdentity: reject,
    }),
  );
});
test("a present wallet address is read at one Polygon block and preserves token precision", async () => {
  let heads = 0;
  const keys = [];
  const reader = async (chain, readAtBlock) => {
    assert.equal(chain, 137);
    heads++;
    const result = await readAtBlock(async (token, data) => {
      keys.push(token);
      assert.equal(
        data.toLowerCase(),
        "0x70a08231" +
          snap.market.address.slice(2).toLowerCase().padStart(64, "0"),
      );
      const value = token === assets.native.address ? 123456789012345678n : 0n;
      return "0x" + value.toString(16).padStart(64, "0");
    });
    return { ...result, block: 1 };
  };
  const data = await readWalletBalances(snap.market.address, reader);
  assert.equal(heads, 1);
  assert.deepEqual(
    keys.sort(),
    Object.values(assets)
      .map((a) => a.address)
      .sort(),
  );
  assert.deepEqual(data.balances, {
    native: "123456789012345678",
    bridged: "0",
  });
  assert.equal(data.block, 1);
  for (const bad of [
    "0x" + "0".repeat(40),
    "",
    "alice.eth",
    "https://example.com",
  ])
    assert.throws(() => normalizeWalletAddress(bad));
});

test("exported evidence distinguishes a recorded quote from an EVM rehearsal and omits the wallet address", async () => {
  const { kraken } = await inspectDestinations(input, release, served);
  const source = {
    mode: "public-address",
    address: snap.market.address,
    block: 100,
  };
  const data = JSON.parse(
    evidenceReport(kraken, "100", source, {
      mode: "saved",
      ...snap.simulation,
    }),
  );
  assert.deepEqual(data.wallet, {
    source: "public-address",
    block: 100,
    balancesTokens: wallet,
  });
  assert.equal(data.decision.shortfall, "100000000");
  assert.equal(data.quoteMode, "recorded");
  assert.equal(data.rehearsal.mode, "saved");
  assert.equal(data.rehearsal.block, data.decision.quote.block);
  const before = JSON.parse(
    evidenceReport(kraken, "100", { mode: "practice" }),
  );
  assert.equal(before.rehearsal, undefined);
});

test("saved model readings match only the exact example and question and cannot supply ungrounded evidence", () => {
  const recorded = read("example-readings.json");
  for (const row of recorded.readings) {
    assert.deepEqual(savedExampleReading(recorded, row.notice, row.question), {
      line: row.line,
      action: "deposit",
    });
    assert.equal(
      savedExampleReading(recorded, row.notice + " Changed.", row.question),
      null,
    );
    assert.equal(
      savedExampleReading(recorded, row.notice, row.question + " Why?"),
      null,
    );
    for (const change of [
      { action: "withdraw" },
      { line: "Unrelated quote" },
    ]) {
      assert.equal(
        savedExampleReading(
          { ...recorded, readings: [{ ...row, ...change }] },
          row.notice,
          row.question,
        ),
        null,
      );
    }
  }
});
