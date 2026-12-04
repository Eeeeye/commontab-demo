import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Wallet } from "ethers";
import {
  groundedOperation,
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
import { verifyDirectory, matchingQuote } from "../assetcheck/network.mjs";
const read = (name) =>
  JSON.parse(
    fs.readFileSync(new URL("../assetcheck/" + name, import.meta.url), "utf8"),
  );
const dir = read("directory.json"),
  snap = read("chain-evidence.json");
const wallet = { native: "0", bridged: "126" };
test("authenticates the ENS-bound catalog and rejects changed records or signer", () => {
  assert.equal(verifyDirectory(dir, snap.identity), snap.identity.signer);
  assert.throws(() =>
    verifyDirectory({ ...dir, data: { ...dir.data, chain: 1 } }, snap.identity),
  );
  assert.throws(() =>
    verifyDirectory(dir, {
      ...snap.identity,
      signer: Wallet.createRandom().address,
    }),
  );
  assert.throws(() =>
    verifyDirectory(dir, { ...snap.identity, endpoint: "https://example.com" }),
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
