// FLAN-T5 scores the complete natural-language description of each available
// tool. Calibrating against a neutral request reduces its preference for short
// or familiar answers. These scores are model outputs, not probabilities.
export const modelId = "google/flan-t5-small";

const readTools = {
  report_shortfall: [
    "Report the current price and the missing amount.",
    "Tell the group the difference between the quote and their budget.",
  ],
  inspect_signer: [
    "Verify the identity of the merchant.",
    "Identify who is authorized to sign the invoice for the studio.",
  ],
  ask_group: [
    "Hold the payment for a person to review.",
    "Cancel the payment and ask for approval.",
  ],
};

const watch = [
  "Wait for the price to fall before paying.",
  "Settle the invoice when the price drops below the approved limit.",
];
const afterQuote = {
  wait_for_market: [
    "Keep monitoring the price until the quote is affordable.",
    "Wait and check the price again before paying the studio.",
    ...watch,
  ],
  simulate_settlement: [
    "Pay the studio once the price is within budget.",
    "Settle the invoice at the approved price.",
  ],
};

export function createToolRanker(tokenizer, model, Tensor) {
  const neutral = new Map();
  async function score(prompt, description) {
    const ids = Array.from(
      tokenizer(description, { add_special_tokens: false }).input_ids.data,
      Number,
    );
    const previous = [0, ...ids.slice(0, -1)];
    const decoder = new Tensor("int64", BigInt64Array.from(previous, BigInt), [
      1,
      previous.length,
    ]);
    const { logits } = await model({
      ...tokenizer(prompt),
      decoder_input_ids: decoder,
    });
    const size = logits.dims[2];
    let total = 0;
    for (const [position, token] of ids.entries()) {
      const row = logits.data.subarray(position * size, (position + 1) * size);
      let max = -Infinity;
      for (const value of row) max = Math.max(max, value);
      let sum = 0;
      for (const value of row) sum += Math.exp(value - max);
      total += row[token] - max - Math.log(sum);
    }
    return total / ids.length;
  }
  return async function rank(brief, question, tools) {
    const prompt = (request) =>
      question +
      "\nCustomer: " +
      request +
      "\nThe customer asked the assistant to:";
    const scores = [];
    for (const [tool, descriptions] of Object.entries(tools)) {
      let best = -Infinity;
      for (const description of descriptions) {
        const key = question + "\n" + description;
        if (!neutral.has(key)) {
          if (neutral.size >= 40) neutral.clear();
          neutral.set(key, await score(prompt("Please help me."), description));
        }
        const value =
          (await score(prompt(brief), description)) - neutral.get(key);
        if (!Number.isFinite(value))
          throw Error("The model returned an invalid tool score.");
        best = Math.max(best, value);
      }
      scores.push({ tool, score: best });
    }
    scores.sort((a, b) => b.score - a.score);
    return scores;
  };
}

export function createToolPlanner(tokenizer, model, Tensor) {
  const rank = createToolRanker(tokenizer, model, Tensor);
  return async function decide(brief, observation) {
    const action = observation
      ? observation.withinBudget
        ? "simulate_settlement"
        : "wait_for_market"
      : "watch_quote";
    const question = observation
      ? "The assistant checked the pool. " +
        observation.summary +
        " What should the assistant do for the customer now?"
      : "What did the customer ask the assistant to do?";
    const scores = await rank(brief, question, {
      [action]: afterQuote[action] ?? watch,
      ...readTools,
    });
    const uncertain =
      scores[0].score < 0.55 || scores[0].score - scores[1].score < 0.2;
    return {
      tool: uncertain ? "ask_group" : scores[0].tool,
      uncertain,
      scores,
    };
  };
}
