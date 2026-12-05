// FLAN-T5 selects the operation and retrieves evidence. Model output is never
// treated as an asset address, a date, an approval or a swap parameter.
import { groundedOperation, passages, shortlist } from "./core.mjs?v=7c53cda6cccb";
let engine;
async function load() {
  const { AutoTokenizer, AutoModelForSeq2SeqLM, Tensor, env } = await import(
    "../inference/runtime/transformers.min.js"
  );
  const base = new URL("../inference/", import.meta.url);
  env.allowLocalModels = false;
  env.remoteHost = base.href;
  env.remotePathTemplate = "{model}/";
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = new URL("runtime/", base).href;
  const sizes = new Map();
  const config = {
    progress_callback(p) {
      if (p.status !== "progress") return;
      sizes.set(p.file, p.loaded);
      self.postMessage({
        mb: Math.round([...sizes.values()].reduce((a, b) => a + b, 0) / 1e6),
      });
    },
  };
  const [tokenizer, model] = await Promise.all([
    AutoTokenizer.from_pretrained("flan-t5-small", config),
    AutoModelForSeq2SeqLM.from_pretrained("flan-t5-small", config),
  ]);
  const start = new Tensor("int64", BigInt64Array.of(0n), [1, 1]);
  return async function choose(question, options) {
    if (options.length === 1) return 0;
    const totals = new Array(options.length).fill(0);
    // Rotate labels to reduce position bias. Each vote is read directly from model logits.
    for (const offset of [0, 1]) {
      const rotated = options.map(
        (_, i) => options[(offset + i) % options.length],
      );
      const letters = rotated.map((_, i) => String.fromCharCode(65 + i));
      const prompt =
        question +
        "\n" +
        rotated.map((v, i) => letters[i] + ") " + v).join("\n") +
        "\nAnswer with the letter:";
      const input = tokenizer(prompt, { truncation: true, max_length: 512 });
      const { logits } = await model({ ...input, decoder_input_ids: start });
      const values = letters.map((l) => {
        const token = Number(
          tokenizer(l, { add_special_tokens: false }).input_ids.data[0],
        );
        return logits.data[token];
      });
      const center = Math.max(...values);
      values.forEach(
        (v, i) => (totals[(i + offset) % options.length] += v - center),
      );
    }
    return totals.indexOf(Math.max(...totals));
  };
}
self.onmessage = async ({ data }) => {
  try {
    engine ??= load();
    const choose = await engine;
    self.postMessage({ reading: true });
    const actions = ["deposit", "withdraw", "unknown"];
    const action =
      actions[
        await choose(
          'User asks: "' + data.question + '". Which action do they want?',
          [
            "Send funds from their wallet into a service.",
            "Move funds out of a service to their wallet.",
            "Something else or unclear.",
          ],
        )
      ];
    const candidates = shortlist(passages(data.notice), data.question);
    if (!candidates.length) throw Error("empty");
    const index = await choose(
      'Question: "' +
        data.question +
        '". Which passage from the notice best answers it?',
      candidates.map((x) => x.line),
    );
    const line = candidates[index].line;
    self.postMessage({
      result: { action: groundedOperation(data.question, line, action), line },
    });
  } catch (e) {
    engine = undefined;
    self.postMessage({ error: e.message || "Model unavailable" });
  }
};
