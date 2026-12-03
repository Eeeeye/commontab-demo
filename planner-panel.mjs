import { createPaymentExercise, runPaymentAgent } from "./payment-agent.mjs?release=57b68ae01642";
import { modelId } from "./payment-model.mjs?release=57b68ae01642";

const examples = {
  pay: "Keep watching the price and pay the studio once the quote is within our budget.",
  report:
    "Show the current price and how much WETH is missing. Leave the payment for me.",
  signer:
    "Verify the identity of who signed our bill. Stop after showing the signer.",
};
const get = (id) => document.getElementById(id);

export function bindPlanner(rpc, artifact, discover) {
  const form = get("plannerForm"),
    brief = get("plannerBrief"),
    status = get("plannerStatus");
  const controls = get("plannerControls");
  let worker,
    counter = 0,
    running = false;
  let exercise = createPaymentExercise(rpc, artifact);
  for (const button of form.querySelectorAll("[data-brief]")) {
    button.onclick = () => {
      brief.value = examples[button.dataset.brief];
    };
  }
  function trace(label, detail, scores) {
    const row = document.createElement("li");
    const title = document.createElement("strong"),
      text = document.createElement("span");
    title.textContent = label;
    text.textContent = detail;
    row.append(title, text);
    if (scores?.length) {
      const details = document.createElement("details"),
        summary = document.createElement("summary");
      summary.textContent = "Inspect model scores";
      details.append(
        summary,
        document.createTextNode(
          scores
            .map((item) => item.tool + " " + item.score.toFixed(2))
            .join(" · "),
        ),
      );
      row.append(details);
    }
    get("plannerTrace").append(row);
    status.textContent = label + "…";
  }
  function decide(request, observation) {
    const id = ++counter;
    worker ??= new Worker(new URL("./planner-worker.mjs?release=57b68ae01642", import.meta.url), {
      type: "module",
    });
    status.textContent = "Loading " + modelId + " in this browser…";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          failed("The model did not respond. Retry on a faster connection."),
        180000,
      );
      function finish() {
        clearTimeout(timer);
        worker.removeEventListener("message", message);
        worker.removeEventListener("error", crashed);
      }
      function failed(reason) {
        finish();
        worker.terminate();
        worker = undefined;
        reject(Error(reason));
      }
      function crashed(e) {
        failed(e.message || "The model worker could not start.");
      }
      function message({ data }) {
        if (data.id !== id) return;
        if (data.error) return failed(data.error);
        if (data.decision) {
          finish();
          resolve(data.decision);
          return;
        }
        if (data.thinking)
          status.textContent = "FLAN-T5 is choosing its next tool…";
        else if (Number.isFinite(data.loading))
          status.textContent =
            "Loading model weights · " + data.loading + " MB read…";
      }
      worker.addEventListener("error", crashed);
      worker.addEventListener("message", message);
      worker.postMessage({ id, brief: request, observation });
    });
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (running || !brief.value.trim()) return;
    running = true;
    controls.disabled = true;
    get("plannerTrace").replaceChildren();
    status.textContent = "Resolving the merchant’s ENS name on Sepolia…";
    status.dataset.state = "running";
    try {
      const result = await runPaymentAgent({
        brief: brief.value.trim(),
        permission: get("plannerPermission").checked,
        moveMarket: get("plannerMarket").checked,
        decide,
        discover,
        exercise,
        trace,
      });
      status.textContent = result;
      status.dataset.state = "done";
    } catch (e) {
      exercise = createPaymentExercise(rpc, artifact);
      status.textContent =
        "Trial paused. " +
        (e?.error?.message || e.shortMessage || e.message) +
        " You can retry.";
      status.dataset.state = "error";
    } finally {
      controls.disabled = false;
      running = false;
    }
  };
  controls.disabled = false;
  status.textContent = "";
}
