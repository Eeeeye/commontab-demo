import { identityName } from "./network.mjs?v=423c6776fe9b";
import { discoverPublisher, verifyTokens } from "./inspection.mjs?v=423c6776fe9b";
import { krakenPolicy, validDate } from "./core.mjs?v=423c6776fe9b";

export function enablePublisherPanel(fetchJSON, tr) {
  const byId = (id) => document.getElementById(id);
  const form = byId("publisher-form");
  const name = byId("publisher-name");
  const status = byId("publisher-status");
  const editor = byId("publisher-edit");
  const date = byId("publisher-cutoff");
  const verdict = byId("publisher-edit-result");
  name.value = identityName;
  let request = 0;
  let state = "idle";
  let proof;
  let difference;

  function link(label, href) {
    const a = document.createElement("a");
    a.textContent = label;
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  function render() {
    status.dataset.state = state;
    status.replaceChildren();
    form.querySelector("button").disabled = state === "loading";
    editor.hidden = !proof;
    if (!proof) {
      const messages = {
        idle: ["", ""],
        loading: [
          "Reading the name and verifying the signed directory…",
          "正在读取名称并核对目录签名…",
        ],
        name: [
          "Enter an .eth name, such as commontab.eth.",
          "请输入 .eth 名称，例如 commontab.eth。",
        ],
        records: [
          "No usable signer and agent endpoint were found for this name on Sepolia.",
          "在 Sepolia 上未找到这个名称可用的签名者和 Agent 入口。",
        ],
        "rpc-unavailable": [
          "Could not reach Sepolia. Retry to get a live result.",
          "暂时无法连接 Sepolia，重试可获取实时结果。",
        ],
        unverified: [
          "The wallet could not verify a signed Polygon rule directory for this name.",
          "钱包未能验证这个名称发布的 Polygon 规则目录。",
        ],
      };
      status.textContent = tr(...messages[state]);
      return;
    }
    const { identity, trusted } = proof;
    const title = document.createElement("strong");
    title.textContent = tr("Publisher signature verified", "发布者签名已核实");
    const facts = document.createElement("dl");
    function row(label, value) {
      const term = document.createElement("dt");
      term.textContent = label;
      const data = document.createElement("dd");
      data.append(value);
      facts.append(term, data);
    }
    row(
      tr("Sepolia record", "Sepolia 链上记录"),
      link(
        identity.name + " · #" + identity.block,
        "https://sepolia.etherscan.io/block/" + identity.block,
      ),
    );
    row(
      tr("Agent card", "Agent 身份卡"),
      link(identity.endpoint, identity.endpoint),
    );
    row(
      tr("ENS signer", "ENS 签名地址"),
      link(
        identity.signer,
        "https://sepolia.etherscan.io/address/" + identity.signer,
      ),
    );
    row(
      tr("Signed rules", "已签名的规则"),
      link(trusted.data.publisher + " ↗", identity.assetDirectory),
    );
    row(
      tr("Published deposit cutoff", "签发的充值截止日"),
      trusted.data.kraken.deposit,
    );
    status.append(title, facts);
    const results = {
      rejected: [
        "Edited copy rejected. The signature no longer matches. The wallet stops before requesting a swap.",
        "副本已被拒绝。签名与改动后的规则不符，钱包会在兑换询价前停止。",
      ],
      verified: [
        "The copy matches the signed rules. The original signature verifies.",
        "副本与发布者签发的规则一致，原签名验证通过。",
      ],
    };
    const result = results[verdict.dataset.state];
    verdict.textContent = result ? tr(...result) : "";
    if (verdict.dataset.state === "rejected" && difference) {
      const versions = (accepted) =>
        accepted.includes("bridged") ? "USDC / USDC.e" : "USDC";
      verdict.textContent += tr(
        " On " +
          difference.day +
          " the edited rule would accept " +
          versions(difference.edited) +
          ". The signed rule accepts " +
          versions(difference.original) +
          ".",
        " 在 " +
          difference.day +
          "，改过的规则会接受 " +
          versions(difference.edited) +
          "。签发的规则接受 " +
          versions(difference.original) +
          "。",
      );
    }
  }

  name.oninput = () => {
    ++request;
    proof = null;
    state = "idle";
    delete verdict.dataset.state;
    render();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const seq = ++request;
    state = "loading";
    proof = null;
    delete verdict.dataset.state;
    render();
    try {
      const result = await discoverPublisher(name.value, fetchJSON);
      if (seq !== request) return;
      proof = result;
      state = "verified";
      const cutoff = result.trusted.data.kraken.deposit;
      const selected = byId("day").value;
      const next = new Date(
        (validDate(selected) && selected > cutoff ? selected : cutoff) +
          "T00:00:00Z",
      );
      next.setUTCDate(next.getUTCDate() + 1);
      date.value = next.toISOString().slice(0, 10);
    } catch (error) {
      if (seq !== request) return;
      state = ["name", "records", "rpc-unavailable"].includes(error.message)
        ? error.message
        : "unverified";
    }
    render();
  };
  date.oninput = () => {
    delete verdict.dataset.state;
    verdict.textContent = "";
  };
  editor.onsubmit = (event) => {
    event.preventDefault();
    if (!proof || !validDate(date.value)) return;
    const copy = structuredClone(proof.trusted);
    copy.data.kraken.deposit = date.value;
    const day = byId("day").value;
    const original = krakenPolicy(
      proof.trusted.data.kraken,
      day,
      "deposit",
    ).accepted;
    const edited = krakenPolicy(copy.data.kraken, day, "deposit").accepted;
    difference =
      original &&
      edited &&
      original.includes("bridged") !== edited.includes("bridged")
        ? { day, original, edited }
        : null;
    try {
      verifyTokens(copy, proof.identity);
      verdict.dataset.state = "verified";
    } catch {
      verdict.dataset.state = "rejected";
    }
    render();
  };
  const followLink = () => {
    if (location.hash === "#publisher" && state === "idle")
      form.requestSubmit();
  };
  window.addEventListener("hashchange", followLink);
  followLink();
  render();
  return render;
}
