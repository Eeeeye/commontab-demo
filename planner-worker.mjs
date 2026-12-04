import { createToolPlanner, createToolRanker } from "./payment-model.mjs?release=8d530217b1bf";
import { createReservePlanner } from "./reserve-model.mjs?release=8d530217b1bf";

let planner;
async function load(id) {
  const { AutoModelForSeq2SeqLM, AutoTokenizer, Tensor, env } = await import(
    "./inference/runtime/transformers.min.js"
  );
  const base = new URL("./inference/", import.meta.url);
  env.allowLocalModels = false;
  env.remoteHost = base.href;
  env.remotePathTemplate = "{model}/";
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = new URL("runtime/", base).href;
  env.backends.onnx.logLevel = "error";
  const sizes = new Map();
  function progress(p) {
    if (p.status !== "progress") return;
    sizes.set(p.file, p.loaded);
    const loaded = [...sizes.values()].reduce((sum, bytes) => sum + bytes, 0);
    self.postMessage({ id, loading: Math.floor(loaded / 1000000) });
  }
  const config = { progress_callback: progress };
  const tokenizer = await AutoTokenizer.from_pretrained(
    "flan-t5-small",
    config,
  );
  const model = await AutoModelForSeq2SeqLM.from_pretrained(
    "flan-t5-small",
    config,
  );
  return {
    payment: createToolPlanner(tokenizer, model, Tensor),
    reserve: createReservePlanner(createToolRanker(tokenizer, model, Tensor)),
  };
}
self.onmessage = async ({ data: { id, brief, observation, desk } }) => {
  try {
    planner ??= load(id);
    const planners = await planner;
    const decide = desk === "reserve" ? planners.reserve : planners.payment;
    self.postMessage({ id, thinking: true });
    self.postMessage({ id, decision: await decide(brief, observation) });
  } catch (error) {
    planner = undefined;
    self.postMessage({
      id,
      error: error.message || "The local model could not run.",
    });
  }
};
