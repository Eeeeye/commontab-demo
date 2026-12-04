import assert from "node:assert/strict";
import { readFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

// Run the shipped browser bundle and its exact weights in a separate Node
// process with a file-backed fetch. This check has no wallet or network access.
const site = pathToFileURL(path.resolve(process.argv[2]) + path.sep);
const assets = new URL("inference/", site);
const origin = new URL("https://model.test/");
const { GITHUB_STEP_SUMMARY } = process.env;
const { createToolPlanner, createToolRanker } = await import(
  new URL("payment-model.mjs", site)
);
const { createReservePlanner, reserveBriefs } = await import(
  new URL("reserve-model.mjs", site)
);
globalThis.self = globalThis;
globalThis.location = origin;
globalThis.process = undefined;
globalThis.fetch = async (input) => {
  const url = new URL(input.url ?? input, origin);
  if (url.origin !== origin.origin)
    throw Error("Unexpected external model request");
  const file = new URL("." + url.pathname, assets);
  if (!file.href.startsWith(assets.href)) throw Error("Unexpected asset path");
  try {
    const bytes = await readFile(fileURLToPath(file));
    return new Response(bytes, {
      headers: {
        "Content-Length": String(bytes.length),
        "Content-Type": file.pathname.endsWith(".wasm")
          ? "application/wasm"
          : "application/octet-stream",
      },
    });
  } catch (error) {
    if (error.code === "ENOENT") return new Response(null, { status: 404 });
    throw error;
  }
};
const { AutoTokenizer, AutoModelForSeq2SeqLM, Tensor, env } = await import(
  new URL("runtime/transformers.min.js", assets)
);
env.allowLocalModels = false;
env.useFSCache = false;
env.useBrowserCache = false;
env.remoteHost = origin.href;
env.remotePathTemplate = "{model}/";
env.backends.onnx.wasm.wasmPaths = new URL("runtime/", origin).href;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.logLevel = "error";
const tokenizer = await AutoTokenizer.from_pretrained("flan-t5-small");
const model = await AutoModelForSeq2SeqLM.from_pretrained("flan-t5-small");
const decide = createToolPlanner(tokenizer, model, Tensor);
const brief =
  "Keep watching the price and pay the studio once the quote is within our budget.";
// Observations recorded on the public judge page at Sepolia block 12,266,112.
const high = {
  withinBudget: false,
  summary:
    "The new quote is still over the signed limit. The pool requires 0.000705176 WETH and the signed cap is 0.000670847 WETH.",
};
const low = {
  withinBudget: true,
  summary:
    "The new quote is within the three signed limits. The WETH cost fell from 0.000705176 to 0.000636517; its signed cap is 0.000670847 WETH.",
};
const cases = [
  [brief, undefined, "watch_quote"],
  [brief, high, "wait_for_market"],
  [brief, low, "simulate_settlement"],
  [
    "Show the current price and how much WETH is missing. Leave the payment for me.",
    undefined,
    "report_shortfall",
  ],
  ["Who is authorized to sign for the studio?", undefined, "inspect_signer"],
  ["Cancel this payment and ask me first.", undefined, "ask_group"],
];
const report = [
  "### Browser model decisions",
  "Google FLAN-T5 Small, quantized ONNX. The runner reuses two recorded Sepolia quotes.",
  "",
  "| Group instruction | Pool observation | Selected tool |",
  "| --- | --- | --- |",
];
for (const [request, observation, expected] of cases) {
  const actual = await decide(request, observation);
  console.log(JSON.stringify({ request, observation, ...actual }));
  assert.equal(actual.tool, expected);
  report.push(
    "| " +
      request +
      " | " +
      (observation?.summary ?? "First instruction") +
      " | `" +
      actual.tool +
      "` |",
  );
}
const reservePlanner = createReservePlanner(
  createToolRanker(tokenizer, model, Tensor),
);
for (const [expected, request] of Object.entries(reserveBriefs)) {
  const decision = await reservePlanner(request);
  console.log("reserve", expected, JSON.stringify(decision));
  assert.equal(decision.tool, expected);
}
for (const [expected, policy, gap, cost, cap] of [
  ["redeem", "fund", "0", "0", "25000000000000000"],
  ["swap", "fund", "200000000", "4243127701451426", "25000000000000000"],
  ["hold", "fund", "200000000", "4243127701451426", "1"],
  ["report", "report", "200000000", "4243127701451426", "0"],
]) {
  const observation = {
    policy,
    gap,
    available: String(1000000000n - BigInt(gap)),
    cost,
    cap,
  };
  const decision = await reservePlanner(reserveBriefs[policy], observation);
  console.log("reserve checkpoint", expected, JSON.stringify(decision));
  assert.equal(decision.tool, expected);
}
if (GITHUB_STEP_SUMMARY)
  await appendFile(GITHUB_STEP_SUMMARY, report.join("\n") + "\n");
