import { formatEther } from "./ethers.js";
import { executePreview, preparePreview } from "./sepolia-preview.mjs?release=57b68ae01642";

const weth = (v) => formatEther(v) + " WETH";
const money = (v) => Number(formatEther(v)).toPrecision(6);

// The public agent only has read and eth_simulateV1 capabilities. A signed
// spending cap remains binding even if the language model chooses a bad tool.
function permitsSimulation(brief, permission) {
  return (
    permission &&
    /\b(pay|settle|release|send)\b/i.test(brief) &&
    !/\b(no|not|never|without|cancel|stop|only|instead|unless|except|first|deadline|tomorrow|after approval)\b|n['’]t\b|\d/i.test(
      brief,
    )
  );
}

export function createPaymentExercise(rpc, artifact) {
  let order;
  return {
    order: () => (order ??= preparePreview(rpc, artifact, undefined, true)),
    read: (plan, phase) => executePreview(rpc, artifact, plan, phase),
  };
}

export async function runPaymentAgent({
  brief,
  permission,
  moveMarket = true,
  decide,
  discover,
  exercise,
  trace,
}) {
  let plan, first, latest, observation;
  const merchant = await discover();
  trace(
    "ENS discovery",
    merchant.name +
      " → " +
      merchant.endpoint +
      ". Its onchain signer matches the merchant card and published invoice signatures.",
  );
  for (let step = 0; step < 3; step++) {
    const choice = await decide(brief, observation);
    trace(
      "Model chose " + choice.tool,
      choice.uncertain
        ? "The available tools scored too closely or too weakly. The agent requests clarification."
        : "Ranked against the tools available at this step.",
      choice.scores,
    );
    if (choice.tool === "ask_group") {
      return "Paused for the group. Clarify whether to check the signer, report the shortfall or pay within the signed budget. 0 wallets debited.";
    }
    if (choice.tool === "inspect_signer") {
      trace("Verified signer", merchant.name + " → " + merchant.signer);
      return (
        merchant.name +
        " authorizes " +
        merchant.signer +
        " on Sepolia. 0 wallets debited."
      );
    }
    if (
      choice.tool === "wait_for_market" &&
      latest &&
      !observation.withinBudget
    ) {
      return "Waiting for an affordable quote. In this market snapshot the three wallets keep their funds. The studio received 0.00 USDC.";
    }
    if (
      !["report_shortfall", "watch_quote", "simulate_settlement"].includes(
        choice.tool,
      )
    )
      throw Error("The model selected an unavailable tool.");
    if (!plan) {
      plan = await exercise.order();
      first = await exercise.read(plan, "initial");
      if (
        first.state !== "over_cap" ||
        first.digest !== plan.digest ||
        first.authorization !== plan.authorization ||
        !first.ensSignerVerified ||
        first.debits.length ||
        first.swaps ||
        BigInt(first.cost) <= BigInt(plan.cap)
      ) {
        throw Error(
          "Could not verify the signed practice order and initial pool quote.",
        );
      }
      trace(
        "Original signed order",
        "Sepolia block " +
          plan.baseBlock +
          " · invoice " +
          plan.digest +
          " · three approvals · cap " +
          weth(plan.cap) +
          ". The first pool quote is " +
          weth(first.cost) +
          ". 0 wallets debited.",
      );
    }
    const cost = latest?.nextQuote ?? first.cost;
    if (choice.tool === "report_shortfall") {
      const difference = BigInt(cost) - BigInt(plan.cap);
      trace(
        "Uniswap budget check",
        "Quote " + weth(cost) + " · signed cap " + weth(plan.cap),
      );
      return (
        (difference > 0n
          ? "The WETH payer is short by " + weth(difference)
          : "The quote now fits the WETH payer’s budget") +
        ". 0 wallets debited. The studio received 0.00 USDC."
      );
    }
    if (choice.tool === "watch_quote" && !latest) {
      latest = await exercise.read(plan, moveMarket ? "quote" : "initial");
      if (
        latest.digest !== plan.digest ||
        latest.authorization !== plan.authorization ||
        latest.cost !== first.cost ||
        !latest.ensSignerVerified
      )
        throw Error("The next quote refers to a different signed order.");
      const nextCost = latest.nextQuote ?? latest.cost;
      const withinBudget = BigInt(nextCost) <= BigInt(plan.cap);
      const summary = withinBudget
        ? "The new quote is within the three signed limits. The WETH cost fell from " +
          money(first.cost) +
          " to " +
          money(nextCost) +
          "; its signed cap is " +
          money(plan.cap) +
          " WETH."
        : "The new quote is still over the signed limit. The pool requires " +
          money(nextCost) +
          " WETH and the signed cap is " +
          money(plan.cap) +
          " WETH.";
      observation = { withinBudget, summary };
      trace(
        "New Uniswap quote",
        summary +
          (moveMarket
            ? " A controlled pool trade produced this observation in the simulation."
            : " The pool was left unchanged for this trial."),
      );
      continue;
    }
    if (choice.tool !== "simulate_settlement" || !observation?.withinBudget)
      throw Error("Settlement requires two observations on the same order.");
    if (!permitsSimulation(brief, permission)) {
      trace(
        "Payment permission",
        "A payment needs an explicit instruction and the simulation permission. Extra amounts or conditions require human review.",
      );
      return "Stopped before settlement for human review. 0 wallets debited.";
    }
    const receipt = await exercise.read(plan, "settle");
    if (
      receipt.state !== "paid" ||
      !receipt.ensSignerVerified ||
      receipt.authorization !== plan.authorization ||
      receipt.digest !== plan.digest ||
      receipt.cost !== latest.nextQuote ||
      BigInt(receipt.cost) > BigInt(plan.cap) ||
      receipt.swaps !== 1 ||
      receipt.debits.length !== 3 ||
      receipt.paidUSDC !== "90.00"
    ) {
      throw Error(
        "The simulated receipt does not match the three approvals and the observed quote.",
      );
    }
    trace(
      "Verified simulated receipt",
      "Same signed invoice " +
        receipt.digest +
        " · WETH spent " +
        weth(receipt.cost) +
        " · 3 contributions · 1 Uniswap swap.",
    );
    return "The studio received 90.00 test USDC in simulation. 3 wallets debited, 1 Uniswap swap. The original signatures covered the payment.";
  }
  return "The agent reached its tool-call limit and paused for the group.";
}
