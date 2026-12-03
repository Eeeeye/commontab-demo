import { executePreview, preparePreview } from "./sepolia-preview.mjs?release=6c0ae14584a6";

// Only the signed, public EVM calls cross from the three trial wallets to the agent.
// Every price and balance in the timeline is decoded from one pinned Sepolia state.
export async function runAgentTrial(
  rpc,
  artifact,
  previous,
  checkpoint,
  pollMs = 10000,
) {
  let plan = previous?.plan;
  let state = previous?.state;
  if (!plan) {
    plan = await preparePreview(rpc, artifact, undefined, true);
    state = {
      phase: "signed",
      invoice: plan.digest,
      authorization: plan.authorization,
      cap: plan.cap,
      baseBlock: plan.baseBlock,
      signedAt: Date.now(),
    };
    await checkpoint(state, plan);
  }
  if (state.phase === "signed") {
    const initial = await executePreview(rpc, artifact, plan);
    if (
      initial.state !== "over_cap" ||
      BigInt(initial.cost) <= BigInt(plan.cap)
    )
      throw Error("The initial quote did not exceed the signed cap.");
    state = {
      ...state,
      phase: "waiting",
      firstQuote: initial.cost,
      checkedAt: Date.now(),
    };
    await checkpoint(state, plan);
  }
  if (state.phase === "waiting") {
    const delay = state.checkedAt + pollMs - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const next = await executePreview(rpc, artifact, plan, "quote");
    if (next.cost !== state.firstQuote)
      throw Error("The initial pool observation changed.");
    if (BigInt(next.nextQuote) > BigInt(plan.cap))
      throw Error(
        "The new quote is still above the signed cap. No payment was made.",
      );
    state = { ...state, phase: "ready", nextQuote: next.nextQuote };
    await checkpoint(state, plan);
  }
  if (state.phase !== "ready") throw Error("Unknown agent checkpoint.");
  const paid = await executePreview(rpc, artifact, plan, "settle");
  if (
    paid.authorization !== state.authorization ||
    paid.digest !== state.invoice ||
    paid.cost !== state.nextQuote ||
    BigInt(paid.cost) > BigInt(state.cap)
  ) {
    throw Error("Settlement disagrees with the original signed order.");
  }
  const receipt = {
    ...state,
    phase: "paid",
    settledAt: Date.now(),
    spent: paid.cost,
    debits: paid.debits,
    swaps: paid.swaps,
    received: paid.paidUSDC,
  };
  await checkpoint(receipt, null);
  return receipt;
}
