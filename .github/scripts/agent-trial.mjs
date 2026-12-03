import { readFileSync, appendFileSync } from "node:fs";
import { JsonRpcProvider, formatEther } from "../../ethers.js";
import { runAgentTrial } from "../../agent-trial.mjs";
import { PUBLIC_RPC, SEPOLIA } from "../../sepolia-network.mjs";

const artifact = JSON.parse(
  readFileSync(new URL("../../CommonTab.json", import.meta.url)),
);
const rpc = new JsonRpcProvider(PUBLIC_RPC, SEPOLIA, {
  staticNetwork: true,
  batchMaxCount: 1,
});
try {
  const receipt = await runAgentTrial(rpc, artifact, null, async (state) => {
    console.log(JSON.stringify(state));
  });
  if (process.env.GITHUB_STEP_SUMMARY) {
    const report = [
      "### Verified hands-off payment",
      "Three disposable payers signed once. This runner checked and settled their order in a read-only Sepolia simulation.",
      "",
      "| First quote (WETH) | Signed cap (WETH) | Final debit (WETH) | Wallets debited | Payment swaps | Studio received |",
      "| --- | --- | --- | --- | --- | --- |",
      `| ${formatEther(receipt.firstQuote)} | ${formatEther(receipt.cap)} | ${formatEther(receipt.spent)} | ${receipt.debits.length} | ${receipt.swaps} | ${receipt.received} test USDC |`,
      "",
      "Sepolia base block " + receipt.baseBlock,
      "",
      "Signed calldata hash `" + receipt.authorization + "`",
      "",
    ];
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join("\n"));
  }
} finally {
  rpc.destroy();
}
