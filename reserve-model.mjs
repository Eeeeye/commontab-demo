export const reserveBriefs = {
  fund: "Prepare the payroll payment. Withdraw available USDC from our vaults first. Swap WETH for any missing USDC within my limit.",
  stable_only:
    "Use only USDC from cash and vault withdrawals. Keep all of our WETH untouched.",
  report:
    "Only report the available balances and payroll shortfall. I want a report without moving any money.",
};

export function createReservePlanner(rank) {
  const choices = {
    fund: [
      "Withdraw available USDC and swap WETH for the missing amount.",
      "Fund payroll by selling WETH for any shortfall.",
    ],
    stable_only: [
      "Use only stablecoins and keep all WETH untouched.",
      "Keep all of our WETH and use only USDC.",
    ],
    report: [
      "Report available balances and the shortfall without moving money.",
      "Only give a report about the balance.",
    ],
  };
  const tools = {
    redeem: [
      "Fund the whole payment from available stablecoins without a swap.",
      "Redeem the USDC withdrawals and leave WETH untouched.",
    ],
    swap: [
      "Buy exactly the missing USDC with the affordable WETH quote.",
      "Cover the shortfall with a WETH swap within budget.",
    ],
    hold: [
      "Put the payment on hold because the quoted price exceeds the spending limit.",
      "Stop and ask for approval when funding is over budget.",
    ],
    report: [
      "Report available balances and the shortfall without moving money.",
      "Only give the owner a report and leave all funds untouched.",
    ],
  };
  return async (brief, observation) => {
    let scores;
    if (observation) {
      const { policy, gap, available, cost, cap } = observation;
      const liquidity =
        BigInt(gap) === 0n
          ? "The available stablecoin withdrawals cover the entire payment. No swap is needed."
          : "There is a stablecoin shortfall. " +
            (BigInt(cost) <= BigInt(cap)
              ? "The exact-output WETH quote is affordable within the signed budget."
              : "The quote exceeds the signed spending limit. The funding is over budget.");
      const note =
        policy === "report"
          ? "Only report the available balances and payroll shortfall. The owner requested a report without moving any money."
          : liquidity +
            " Available USDC base units " +
            available +
            ", missing " +
            gap +
            ". Quoted WETH wei " +
            cost +
            ", signed cap " +
            cap +
            ".";
      const inspectOnly =
        policy === "report" || (BigInt(gap) > 0n && BigInt(cost) > BigInt(cap));
      const eligible = inspectOnly
        ? { hold: tools.hold, report: tools.report }
        : tools;
      scores = await rank(
        note,
        "Choose the next treasury tool using the latest verified observation.",
        eligible,
      );
    } else
      scores = await rank(
        brief,
        "What did the customer ask the assistant to do?",
        choices,
      );
    const uncertain =
      scores[0].score < 0.55 || scores[0].score - scores[1].score < 0.2;
    return { tool: uncertain ? "clarify" : scores[0].tool, uncertain, scores };
  };
}
