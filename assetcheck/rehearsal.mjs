// Read-only RPC simulation. Both wallet balances exist only in the hypothetical block.
import {
  AbiCoder,
  Interface,
  keccak256,
  toBeHex,
  toQuantity,
  id,
} from "ethers";
import { assets } from "./core.mjs?v=423c6776fe9b";
import { rpcCall, rpcs } from "./network.mjs?v=423c6776fe9b";
const coder = AbiCoder.defaultAbiCoder();
const token = new Interface([
  "function balanceOf(address) view returns(uint256)",
  "function approve(address,uint256) returns(bool)",
]);
const swap = new Interface([
  "function exactOutputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountOut,uint256 amountInMaximum,uint160 sqrtPriceLimitX96)) payable returns(uint256)",
]);
const router = "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45";
// Use a distinct empty synthetic account rather than an existing funded wallet.
export const practiceAddress = "0x00000000000000000000000000544f4b454e4649";
const word = (n) => toBeHex(n, 32);
function key(slot) {
  return keccak256(
    coder.encode(["address", "uint256"], [practiceAddress, slot]),
  );
}
const balanceData = token.encodeFunctionData("balanceOf", [practiceAddress]);
export async function findPracticeSlots() {
  const url = rpcs[137][0],
    slots = {};
  for (const [name, asset] of Object.entries(assets)) {
    const stateDiff = {};
    for (let i = 0; i < 32; i++) stateDiff[key(i)] = word(1000 + i);
    const raw = await rpcCall(url, "eth_call", [
      { to: asset.address, data: balanceData },
      "latest",
      { [asset.address]: { stateDiff } },
    ]);
    const value =
      Number(token.decodeFunctionResult("balanceOf", raw)[0]) - 1000;
    if (!Number.isInteger(value) || value < 0 || value >= 32)
      throw Error("Practice balance layout unavailable for " + name);
    slots[name] = value;
  }
  return slots;
}
export async function simulateSwap(q, balances, maxIn, slots) {
  const from = assets[q.from].address,
    out = assets[q.out].address;
  const call = (to, data) => ({
    from: practiceAddress,
    to,
    data,
    gas: "0x1e8480",
  });
  const calls = [
    call(from, balanceData),
    call(out, balanceData),
    call(from, token.encodeFunctionData("approve", [router, maxIn])),
    call(
      router,
      swap.encodeFunctionData("exactOutputSingle", [
        [from, out, q.fee, practiceAddress, q.amountOut, maxIn, 0],
      ]),
    ),
    call(from, balanceData),
    call(out, balanceData),
  ];
  const stateOverrides = {};
  for (const [name, asset] of Object.entries(assets))
    stateOverrides[asset.address] = {
      stateDiff: { [key(slots[name])]: word(balances[name]) },
    };
  const options = {
    blockStateCalls: [{ stateOverrides, calls }],
    validation: false,
  };
  const errors = [];
  for (const url of rpcs[137]) {
    try {
      const chain = await rpcCall(url, "eth_chainId", []);
      if (Number(chain) !== 137) throw Error("chain");
      const [block] = await rpcCall(url, "eth_simulateV1", [
        options,
        toQuantity(q.block),
      ]);
      const rows = block.calls;
      if (
        rows.length !== calls.length ||
        rows.some((c) => Number(c.status) !== 1)
      )
        throw Error("simulation");
      const value = (i) =>
        token.decodeFunctionResult("balanceOf", rows[i].returnData)[0];
      const input = swap.decodeFunctionResult(
        "exactOutputSingle",
        rows[3].returnData,
      )[0];
      if (
        value(0) !== balances[q.from] ||
        value(1) !== balances[q.out] ||
        value(0) - value(4) !== input ||
        input <= 0n ||
        input > maxIn ||
        value(5) - value(1) !== BigInt(q.amountOut)
      )
        throw Error("deltas");
      if (
        !rows[3].logs.some(
          (l) =>
            l.topics[0]?.toLowerCase() ===
            id(
              "Swap(address,address,int256,int256,uint160,uint128,int24)",
            ).toLowerCase(),
        )
      )
        throw Error("swap event");
      return {
        block: q.block,
        fee: q.fee,
        from: q.from,
        out: q.out,
        amountOut: q.amountOut,
        amountIn: String(input),
        router,
        swapGas: Number(rows[3].gasUsed),
        before: Object.fromEntries(
          Object.entries(balances).map(([k, v]) => [k, String(v)]),
        ),
        after: { [q.from]: String(value(4)), [q.out]: String(value(5)) },
      };
    } catch (e) {
      errors.push(e.message);
    }
  }
  throw Error(errors.join(" / "));
}
