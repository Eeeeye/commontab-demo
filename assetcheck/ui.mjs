import { evidenceReport, inspectDestinations } from "./inspection.mjs?v=511965266cf0";
import {
  assets,
  urls,
  compound,
  units,
  quantity,
  validDate,
  assetKey,
  rehearse,
  marketAddress,
  passages,
  noticeClaim,
  savedExampleReading,
} from "./core.mjs?v=511965266cf0";
import {
  directoryURL,
  verifyDirectory,
  readMarket,
  readWalletBalances,
  normalizeWalletAddress,
} from "./network.mjs?v=511965266cf0";
import { simulateSwap } from "./rehearsal.mjs?v=511965266cf0";
import { enableSheetDrag } from "./sheet.mjs?v=511965266cf0";
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let zh = params.get("lang") === "zh";
const tr = (en, cn) => (zh ? cn : en);
const set = (id, txt) => {
  $(id).textContent = txt;
};
function node(tag, txt) {
  const el = document.createElement(tag);
  el.textContent = txt;
  return el;
}
function link(txt, url) {
  const a = node("a", txt);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function localize() {
  document.documentElement.lang = zh ? "zh-CN" : "en";
  document
    .querySelectorAll("[data-en]")
    .forEach((el) => (el.textContent = zh ? el.dataset.zh : el.dataset.en));
  set("lang", zh ? "English" : "中文");
}
function formFields() {
  $("contract-fields").hidden = $("target").value !== "contract";
  markSelected();
}
function noticeFields() {
  $("notice-url-row").hidden = $("source").value !== "url";
  $("notice-text-row").hidden = !["paste", "example"].includes(
    $("source").value,
  );
}
async function json(url) {
  const r = await fetch(url, {
    cache: "no-cache",
    signal: AbortSignal.timeout(7500),
  });
  if (!r.ok) throw Error("source");
  return r.json();
}
const releaseEvidence = JSON.parse(
  $("release-evidence")?.textContent.trim() || "null",
);
const records = releaseEvidence
  ? Promise.resolve([
      releaseEvidence.directory,
      releaseEvidence.snapshot,
      releaseEvidence.card,
    ])
  : Promise.all([
      json("./directory.json"),
      json("./chain-evidence.json"),
      json("../merchant.json"),
    ]);
const evidence = records.then(([dir, snap, card]) => {
  if (
    card.assetDirectory !== directoryURL ||
    card.name !== "commontab.eth" ||
    card.signer?.toLowerCase() !== snap.identity.signer.toLowerCase()
  )
    throw Error("identity");
  verifyDirectory(dir, snap.identity);
  if (
    dir.data.chain !== 137 ||
    Object.keys(assets).some(
      (k) => dir.data.tokens[k].address !== assets[k].address,
    )
  )
    throw Error("identity");
  return { dir, snap, card };
});
evidence.catch(() => {});
const exampleNotice =
  "The Polygon market at " +
  compound +
  " accepts deposits in native USDC only. Please keep the receipt for your records.";
let generation = 0,
  last,
  reading = 0,
  readerWorker,
  cancelRead,
  foundOp = null,
  foundContract = null;
function blockLink(chain, block) {
  return (
    (chain === 137
      ? "https://polygonscan.com/block/"
      : "https://sepolia.etherscan.io/block/") + block
  );
}
function outcome(state) {
  const symbol = (k) => assets[k].symbol;
  const {
    result: r,
    policy,
    target,
    quoteMode,
    live,
    sourceRead,
    identity,
    idMode,
  } = state;
  $("result").replaceChildren();
  $("result").dataset.state = r.status;
  set("receipt", "");
  $("practice").hidden = true;
  const labels = {
    direct: ["Use as is", "可直接使用"],
    convert: ["Prepare a swap", "需要兑换"],
    withdraw: ["Venue policy", "平台规则"],
    short: ["Over balance", "余额不足"],
    review: ["Needs evidence", "需要核实"],
  };
  set("status", tr(...labels[r.status]));
  const headings = {
    direct: () =>
      tr(
        "Your " + symbol(r.out) + " already fits.",
        "你手里的 " + symbol(r.out) + " 可以直接用。",
      ),
    convert: () =>
      tr(
        "Prepare " + quantity(r.shortfall) + " " + symbol(r.out) + ".",
        "还需备好 " + quantity(r.shortfall) + " " + symbol(r.out) + "。",
      ),
    short: () =>
      tr("The available balance is too low.", "现有余额不足以覆盖这笔兑换。"),
    withdraw: () =>
      policy.accepted.includes("bridged")
        ? tr("USDC.e withdrawals are open.", "这一天仍可提取 USDC.e。")
        : tr("Withdraw native USDC.", "这一天只能提取原生 USDC。"),
    review: () => tr("Check the destination first.", "需要核实目标信息。"),
  };
  $("result").append(node("h3", headings[r.status]()));
  const why =
    target === "kraken" && policy.cutoff
      ? tr(
          (state.action === "withdraw" ? "Withdrawal" : "Deposit") +
            " support for Polygon USDC.e ends on " +
            policy.cutoff +
            ".",
          "Kraken 的 Polygon USDC.e " +
            (state.action === "withdraw" ? "提现" : "充值") +
            "从 " +
            policy.cutoff +
            " 起停用。",
        )
      : sourceRead
        ? tr(
            "The contract reports " +
              (assetKey(sourceRead.asset)
                ? symbol(assetKey(sourceRead.asset))
                : "another token") +
              " through " +
              sourceRead.method +
              ".",
            "这个合约的 " +
              sourceRead.method +
              " 返回" +
              (assetKey(sourceRead.asset)
                ? symbol(assetKey(sourceRead.asset))
                : "其他代币") +
              "。",
          )
        : "";
  let next = "";
  if (r.status === "direct")
    next = tr(
      "You can prepare the full " +
        quantity(r.amount) +
        " from this wallet without a swap.",
      "当前钱包已有足额的 " + quantity(r.amount) + "，可以省掉兑换。",
    );
  if (r.status === "convert")
    next = tr(
      "Only the missing amount is quoted. The rest of your wallet stays where it is.",
      "Uniswap 只询价缺少的部分，余额中已有的原生或桥接币会优先使用。",
    );
  if (r.status === "withdraw")
    next = tr(
      "This is an exchange withdrawal. Choose the network and version in Kraken; wallet funds are not used.",
      "这是从交易所向外提现。应在 Kraken 选择网络和币种版本，不会动用钱包余额。",
    );
  if (r.status === "short")
    next = tr(
      "The quoted input including a 0.5% buffer exceeds your " +
        symbol(r.from) +
        " balance.",
      "计入 0.5% 价格余量后，需要的 " + symbol(r.from) + " 超出了钱包余额。",
    );
  if (r.status === "review") {
    const reasons = {
      date: [
        "The selected date predates this notice or is invalid.",
        "该日期无效或早于这份公告。",
      ],
      paused: [
        "Supply is paused at the observed block.",
        "读取区块显示这个市场已暂停存入。",
      ],
      asset: [
        "This market uses an asset outside the two supported Polygon tokens.",
        "这个合约的基础资产不在试玩支持的两种 Polygon 代币中。",
      ],
      quote: [
        "No verifiable quote for this exact amount. Retry the live check or change the amount.",
        "该精确数量没有可验证的报价。可以重新实时查询，或更改数量。",
      ],
      unsupported: [
        "This address does not identify a supported underlying token.",
        "无法从这个地址核实支持的底层代币。",
      ],
      rpc: [
        "The live Polygon read is unavailable. A new address needs a successful onchain read.",
        "Polygon 节点暂时不可用，新地址需要先成功读取链上数据。",
      ],
      conflict: [
        "The new chain read does not verify the asset in the notice.",
        "最新的链上读取未能验证公告中的代币。",
      ],
      before: [
        "A new address requires a live check.",
        "新地址需要实时读取合约。",
      ],
    };
    next = tr(...(reasons[r.reason] || reasons.unsupported));
  }
  $("result").append(node("p", [why, next].filter(Boolean).join(" ")));
  if (r.quote) {
    const metrics = node("div", "");
    metrics.className = "amounts";
    for (const [name, val] of [
      [
        tr("Quoted input", "预计支出"),
        quantity(r.input) + " " + symbol(r.from),
      ],
      [
        tr("Maximum · 0.5% buffer", "支出上限 · 含 0.5% 余量"),
        quantity(r.maxIn) + " " + symbol(r.from),
      ],
    ]) {
      const item = node("div", "");
      item.append(node("span", name), node("b", val));
      metrics.append(item);
    }
    $("result").append(metrics);
  }
  if (r.status === "convert") {
    $("practice").hidden = false;
    set("practice", tr("Rehearse conversion →", "演练这笔兑换 →"));
  }
  const details = node("details", "");
  details.className = "trace";
  details.open = false;
  details.append(
    node("summary", tr("What the agent checked", "Agent 核对了什么")),
  );
  const list = node("ul", "");
  const mode = (m) =>
    m === "live"
      ? tr("live read", "实时读取")
      : tr("recorded block", "区块快照");
  function trace(line, chain, block) {
    const li = node("li", line);
    if (block) {
      li.append(" ", link("#" + block, blockLink(chain, block)));
    }
    list.append(li);
  }
  trace(
    tr(
      "ENSv2 · commontab.eth → signed token and policy directory",
      "ENSv2 · commontab.eth → 已验签的代币与规则目录",
    ) +
      " · " +
      mode(idMode),
    11155111,
    identity.block,
  );
  if (target === "kraken")
    trace(
      tr(
        "Kraken · reviewed notice dated 2026-11-05, applied to ",
        "Kraken · 按 2026-11-05 公告核对所选日期 ",
      ) + state.day,
    );
  if (sourceRead)
    trace(
      sourceRead.method +
        " → " +
        sourceRead.asset.slice(0, 9) +
        "…" +
        sourceRead.asset.slice(-6) +
        " · " +
        mode(state.marketMode),
      137,
      sourceRead.block,
    );
  if (r.quote)
    trace(
      tr(
        "Uniswap v3 · exact output, direct pools, fee tier ",
        "Uniswap v3 · 按缺口询价，直连池费率 ",
      ) +
        r.quote.fee / 10000 +
        "% · " +
        mode(quoteMode),
      137,
      r.quote.block,
    );
  if (!live && r.status === "convert")
    trace(
      tr(
        "Use “Refresh live” for a fresh onchain quote. Gas is separate.",
        "点击“实时核对”可读取最新链上报价，Gas 另计。",
      ),
    );
  details.append(list);
  const refs = node("div", "");
  refs.className = "links";
  refs.append(
    link(tr("Token contracts ↗", "代币合约 ↗"), urls.circle),
    link(tr("Signed directory ↗", "签名目录 ↗"), directoryURL),
  );
  if (target === "kraken")
    refs.append(link(tr("Kraken notice ↗", "Kraken 公告 ↗"), urls.kraken));
  if (sourceRead)
    refs.append(
      link(
        tr("Market contract ↗", "市场合约 ↗"),
        "https://polygonscan.com/address/" +
          sourceRead.address +
          "#readProxyContract",
      ),
    );
  if (r.quote) refs.append(link("Uniswap ↗", urls.uniswap));
  if (target === "kraken" || target === "compound") {
    const compare = node(
      "button",
      target === "kraken"
        ? tr("Try this wallet at Compound →", "用同一个钱包试试 Compound →")
        : tr("Try this wallet at Kraken →", "用同一个钱包试试 Kraken →"),
    );
    compare.className = "compare";
    compare.type = "button";
    compare.id = "compare-destination";
    compare.onclick = () => {
      chooseDestination(target === "kraken" ? "compound" : "kraken");
    };
    refs.append(compare);
  }
  details.append(refs);
  const save = node(
    "button",
    tr("Download evidence (.json) ↓", "下载核验记录 (.json) ↓"),
  );
  save.className = "compare";
  save.type = "button";
  save.id = "export-evidence";
  save.onclick = () => {
    const json = evidenceReport(
      state,
      $("amount").value,
      importedWallet
        ? { mode: "public-address", block: importedWallet.block }
        : { mode: "practice" },
      receipts.get(state),
    );
    const url = URL.createObjectURL(
      new Blob([json], { type: "application/json" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "tokenfit-" + state.target + "-evidence.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  refs.append(save);
  $("sources").replaceChildren(details);
  $("practice").disabled = false;
  const previous = receipts.get(state);
  if (previous) {
    $("receipt").append(renderReceipt(state, previous));
    $("practice").hidden = true;
  }
}
let views = null;
const receipts = new WeakMap();
let refreshTimer;
let expectedContract = null;
let walletData = { native: "0", bridged: "126" };
let practiceData = { ...walletData };
let importedWallet = null;
let walletRequest = 0;

const venueName = (key) =>
  key === "kraken"
    ? "Kraken"
    : key === "compound"
      ? "Compound III"
      : tr("Polygon contract", "Polygon 合约");
function wallet() {
  return { ...walletData };
}

function showWallet() {
  set(
    "wallet-title",
    importedWallet
      ? tr("Public wallet", "公开钱包")
      : tr("Practice wallet", "试玩钱包"),
  );
  for (const key of ["native", "bridged"])
    set("balance-" + key, walletData[key]);
  const origin = $("wallet-origin");
  if (!importedWallet) {
    origin.textContent = tr(
      "Editable balances · no wallet connection",
      "余额可编辑 · 无需连接钱包",
    );
  } else {
    origin.replaceChildren(
      document.createTextNode(
        importedWallet.address.slice(0, 8) +
          "…" +
          importedWallet.address.slice(-6) +
          " · Polygon",
      ),
      link("#" + importedWallet.block, blockLink(137, importedWallet.block)),
    );
  }
}
function walletTab(publicAddress) {
  walletRequest++;
  $("practice-wallet").hidden = publicAddress;
  $("address-wallet").hidden = !publicAddress;
  for (const [id, active] of [
    ["tab-practice", !publicAddress],
    ["tab-address", publicAddress],
  ])
    $(id).setAttribute("aria-pressed", String(active));
  $("import-wallet").disabled = false;
  set("wallet-message", "");
}
$("wallet-edit").onclick = () => {
  $("bridged").value = practiceData.bridged;
  $("native").value = practiceData.native;
  $("wallet-address").value = importedWallet?.address || "";
  walletTab(!!importedWallet);
  $("wallet-dialog").showModal();
};
$("tab-practice").onclick = () => walletTab(false);
$("tab-address").onclick = () => walletTab(true);
enableSheetDrag(
  $("wallet-dialog"),
  $("wallet-dialog").querySelector(".sheet-grip"),
);
$("wallet-dialog").addEventListener("close", () => {
  walletRequest++;
});
$("practice-wallet").onsubmit = (event) => {
  event.preventDefault();
  try {
    practiceData = {
      native: quantity(units($("native").value)),
      bridged: quantity(units($("bridged").value)),
    };
  } catch {
    set(
      "wallet-message",
      tr(
        "Enter two non-negative amounts, up to six decimal places.",
        "请填写两项非负余额，最多六位小数。",
      ),
    );
    return;
  }
  importedWallet = null;
  walletData = { ...practiceData };
  $("wallet-dialog").close();
  showWallet();
  check();
};
$("wallet-address").addEventListener("input", () => {
  walletRequest++;
  $("import-wallet").disabled = false;
  set("wallet-message", "");
});
$("address-wallet").onsubmit = async (event) => {
  event.preventDefault();
  const seq = ++walletRequest;
  try {
    const address = normalizeWalletAddress($("wallet-address").value);
    $("import-wallet").disabled = true;
    set(
      "wallet-message",
      tr(
        "Reading both contracts at the same block…",
        "正在同一区块读取两份代币合约…",
      ),
    );
    const observed = await readWalletBalances(address);
    if (seq !== walletRequest || !$("wallet-dialog").open) return;
    const amounts = {
      native: quantity(observed.balances.native),
      bridged: quantity(observed.balances.bridged),
    };
    for (const value of Object.values(amounts)) units(value);
    importedWallet = observed;
    walletData = amounts;
    $("wallet-dialog").close();
    showWallet();
    check();
  } catch (error) {
    if (seq !== walletRequest) return;
    const invalid =
      error.message === "address" || error.code === "INVALID_ARGUMENT";
    set(
      "wallet-message",
      invalid
        ? tr(
            "Use a valid Polygon 0x address.",
            "请输入有效的 Polygon 0x 地址。",
          )
        : tr(
            "The balances could not be read. Your existing wallet is still selected.",
            "暂时无法读取两种余额，当前仍使用原钱包。",
          ),
    );
  } finally {
    if (seq === walletRequest) $("import-wallet").disabled = false;
  }
};

const stateLabels = {
  direct: ["Ready as is", "可直接使用"],
  convert: ["Swap needed", "需要兑换"],
  withdraw: ["Withdrawal rules", "提现规则"],
  short: ["Over balance", "余额不足"],
  review: ["Needs evidence", "需要核实"],
};
function markSelected() {
  for (const key of ["kraken", "compound"])
    $("route-" + key).setAttribute(
      "aria-pressed",
      String($("target").value === key),
    );
  set("selected-name", venueName($("target").value));
}
function renderCards() {
  markSelected();
  for (const key of ["kraken", "compound"]) {
    const v = views?.[key],
      r = v?.result;
    const kind = r?.status || (v?.error ? "review" : "loading");
    $("route-" + key).dataset.kind = kind;
    set(
      "decision-" + key,
      r
        ? tr(...stateLabels[kind])
        : v?.error
          ? tr("Check inputs", "检查输入")
          : tr("Checking…", "核对中…"),
    );
    const accepted = v?.policy?.accepted
      ?.map((k) => assets[k].symbol)
      .join(" / ");
    const note = accepted
      ? (key === "kraken"
          ? v.action === "withdraw"
            ? tr("Withdrawals · ", "可提取 · ")
            : tr("Deposits · ", "可充值 · ")
          : tr("Contract accepts · ", "合约接受 · ")) + accepted
      : r?.reason === "paused"
        ? tr("Contract reports supply paused", "合约已暂停存入")
        : v
          ? tr("See decision below", "查看下方判断")
          : tr("Checking the evidence", "正在核对证据");
    set("reason-" + key, note);
  }
  if (!views) {
    set("mode", tr("Checking sources…", "核对来源中…"));
    return;
  }
  const modes = Object.values(views).flatMap((v) =>
    [v.idMode, v.marketMode, v.quoteMode].filter(Boolean),
  );
  set(
    "mode",
    modes.length && modes.every((m) => m === "live")
      ? tr("Live chain reads", "实时链上读取")
      : modes.includes("live")
        ? tr("Live + recorded reads", "实时读取 + 区块快照")
        : tr("Recorded evidence", "区块快照"),
  );
}
function showSelection() {
  markSelected();
  const view = views?.[$("target").value];
  if (!view) return;
  if (view.error) {
    last = null;
    showError(view.error);
    return;
  }
  last = view;
  outcome(view);
}
function showError(code) {
  $("result").dataset.state = "error";
  $("practice").hidden = true;
  set("receipt", "");
  set("sources", "");
  set("status", tr("Check stopped", "已停止"));
  const errors = {
    amount: [
      "Enter a positive target and two valid balances (up to six decimals).",
      "请输入大于零的目标数量与两项有效余额，最多六位小数。",
    ],
    address: [
      "Enter a Polygon contract address or PolygonScan link.",
      "请输入 Polygon 合约地址或 PolygonScan 链接。",
    ],
    date: ["Choose a valid date.", "请选择有效日期。"],
    identity: [
      "Could not verify the ENS identity and signed directory. Refresh to retry.",
      "未能验证 ENS 身份与签名目录，可重新实时核对。",
    ],
  };
  set("result", tr(...(errors[code] || errors.identity)));
}
async function check(live = true, expected = expectedContract) {
  clearTimeout(refreshTimer);
  const seq = ++generation;
  last = null;
  views = null;
  $("check").disabled = true;
  $("practice").hidden = true;
  set("receipt", "");
  set("sources", "");
  set("status", tr("Checking", "正在核对"));
  delete $("result").dataset.state;
  set(
    "result",
    tr(
      "Checking the destination, token and available balance…",
      "正在核对目的地、代币版本与可用余额…",
    ),
  );
  renderCards();
  const request = {
    live,
    expected,
    day: $("day").value,
    action: $("action").value,
    amount: $("amount").value,
    bal: wallet(),
    custom: $("target").value === "contract" ? $("contract").value : null,
  };
  try {
    const results = await inspectDestinations(request, await evidence, json);
    if (seq !== generation) return;
    views = results;
    renderCards();
    showSelection();
  } catch (error) {
    if (seq !== generation) return;
    for (const key of ["kraken", "compound"]) {
      $("route-" + key).dataset.kind = "review";
      set("decision-" + key, tr("Unverified", "未核实"));
      set("reason-" + key, tr("Source verification stopped", "来源核验已停止"));
    }
    set("mode", tr("Unavailable", "读取失败"));
    showError(error.message);
  } finally {
    if (seq === generation) $("check").disabled = false;
  }
}
function chooseDestination(key) {
  $("target").value = key;
  formFields();
  // A rehearsal in progress belongs to the previous selection.
  if (views?.[key]) {
    generation++;
    showSelection();
  } else if (key === "contract" || !$("check").disabled)
    check(key === "contract" && !!$("contract").value);
}

function renderReceipt(view, report) {
  const proven = report.mode !== "estimate";
  const simulated =
    report.mode === "live"
      ? tr("Router simulation verified", "路由合约模拟已核实")
      : proven
        ? tr("Recorded router simulation", "已记录的路由合约模拟")
        : tr("Balance estimate only", "仅余额估算");
  const box = node("div", "");
  box.className = "receipt";
  box.dataset.proof = report.mode;
  box.append(node("b", simulated));
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  for (const label of [
    tr("Asset", "代币"),
    tr("Before", "演练前"),
    tr("After", "演练后"),
  ]) {
    const th = node("th", label);
    th.scope = "col";
    header.append(th);
  }
  const body = table.createTBody();
  for (const key of ["native", "bridged"]) {
    const row = body.insertRow();
    const symbol = node("th", assets[key].symbol);
    symbol.scope = "row";
    row.append(symbol);
    row.insertCell().textContent = proven
      ? quantity(report.before[key])
      : view.bal[key];
    row.insertCell().textContent = proven
      ? quantity(report.after[key])
      : report.afterTokens[key];
  }
  box.append(table);
  const note = node(
    "p",
    proven
      ? tr(
          "Exact output and both balances checked at ",
          "已核对到账数量与两种余额，区块 ",
        )
      : tr(
          "The RPC did not verify execution for these inputs.",
          "节点未能验证这组输入的执行结果。",
        ),
  );
  if (proven)
    note.append(link("#" + report.block, blockLink(137, report.block)));
  box.append(
    note,
    node(
      "p",
      tr(
        "Read-only rehearsal. Balances are simulated.",
        "这是只读演练，余额变动仅发生在模拟中。",
      ),
    ),
  );
  return box;
}

$("practice").onclick = async () => {
  if (!last || last.result.status !== "convert") return;
  const view = last,
    seq = generation,
    r = view.result;
  const after = rehearse(r, view.bal);
  $("practice").disabled = true;
  set(
    "receipt",
    tr(
      "Running the Uniswap router in a read-only EVM simulation…",
      "正在 EVM 中只读演练 Uniswap 兑换…",
    ),
  );
  let proof, mode;
  try {
    const { snap } = await evidence;
    const balances = {
      native: units(view.bal.native),
      bridged: units(view.bal.bridged),
    };
    const saved = snap.simulation;
    const exact =
      saved &&
      saved.block === r.quote.block &&
      saved.from === r.from &&
      saved.out === r.out &&
      saved.amountOut === String(r.shortfall) &&
      Object.keys(balances).every(
        (k) => String(balances[k]) === saved.before[k],
      ) &&
      saved.fee === r.quote.fee;
    if (!view.live && exact) {
      proof = saved;
      mode = "saved";
    } else {
      try {
        proof = await simulateSwap(r.quote, balances, r.maxIn, snap.slots);
        mode = "live";
      } catch {
        if (exact) {
          proof = saved;
          mode = "saved";
        }
      }
    }
  } finally {
    if (seq === generation) {
      const data = proof
        ? { mode, ...proof }
        : { mode: "estimate", afterTokens: after };
      receipts.set(view, data);
      $("receipt").replaceChildren(renderReceipt(view, data));
      $("practice").hidden = true;
    }
    if (seq === generation) $("practice").disabled = false;
  }
};
let lastNotice = null;
function renderNotice({
  readingMode,
  source,
  notice,
  supported,
  action,
  line,
  external,
  actual,
}) {
  $("apply").hidden = true;
  $("correct").hidden = true;
  foundOp = null;
  foundContract = null;
  delete $("answer").dataset.crosscheck;
  const names = {
    deposit: tr("deposit", "充值"),
    withdraw: tr("withdrawal", "提现"),
    unknown: tr("unclear", "待澄清"),
  };
  const para = node(
    "p",
    readingMode === "recorded"
      ? tr(
          "Saved FLAN-T5 reading of this exact example",
          "此固定示例已保存的 FLAN-T5 阅读结果",
        )
      : tr(
          "Passage selected by FLAN-T5 in this browser",
          "本次由浏览器内的 FLAN-T5 选出的段落",
        ),
  );
  para.className = "passage";
  para.append(node("br", ""), node("strong", line));
  $("answer").replaceChildren(para);
  if (!external)
    $("answer").append(
      node(
        "p",
        tr(
          "This passage concerns " + names[action] + ".",
          "原文涉及的操作为" + names[action] + "。",
        ),
      ),
    );
  if (external) {
    const readingNote = node("p", "");
    let proof;
    if (!actual) {
      $("answer").dataset.crosscheck = "unavailable";
      readingNote.textContent = tr(
        "The contract did not confirm the asset. Run the check again to verify it.",
        "暂时无法从合约确认资产。可以再次核验。",
      );
    } else {
      const key = assetKey(actual.asset),
        sym = key ? assets[key].symbol : actual.asset;
      const matches = key === external.version && actual.paused !== true;
      readingNote.textContent = matches
        ? tr(
            "Use the verified asset to check your wallet balance.",
            "可以用合约确认的资产检查你的钱包余额。",
          )
        : actual.paused
          ? tr(
              "Check again when deposits reopen.",
              "市场恢复存入后，请重新核验。",
            )
          : tr(
              "Verify the intended market before preparing this deposit.",
              "请先核对目的地，再准备用于存入的代币。",
            );
      readingNote.append(
        " ",
        link(
          actual.method + " · #" + actual.block,
          blockLink(137, actual.block),
        ),
      );
      proof = node("div", "");
      proof.className = "proof-grid";
      for (const [label, value] of [
        [tr("Notice claims", "公告声称"), assets[external.version].symbol],
        [tr("Contract returns", "合约返回"), sym],
      ]) {
        const item = node("div", "");
        item.append(node("span", label), node("b", value));
        proof.append(item);
      }
      $("correct").hidden =
        matches || source !== "example" || notice !== exampleNotice;
      $("answer").dataset.crosscheck = matches ? "match" : "hold";
      if (matches) {
        foundOp = "contract";
        foundContract = external;
        $("apply").hidden = false;
      }
    }
    const state = $("answer").dataset.crosscheck;
    const verdicts = {
      unavailable: ["?", tr("Waiting for contract evidence", "等待合约证据")],
      hold: [
        "!",
        actual?.paused
          ? tr("Market deposits paused", "市场已暂停存入")
          : tr("Hold this deposit", "暂停这笔存入"),
      ],
      match: ["✓", tr("Asset confirmed", "资产已核实")],
    };
    const [symbol, title] = verdicts[state];
    const heading = node("h3", "");
    heading.className = "notice-verdict";
    const glyph = node("span", symbol);
    glyph.className = "state-symbol";
    glyph.setAttribute("aria-hidden", "true");
    heading.append(glyph, title);
    $("answer").prepend(...[heading, proof, readingNote].filter(Boolean));
  } else if (supported) {
    foundOp = action;
    $("apply").hidden = false;
  } else
    $("answer").append(
      node(
        "p",
        source === "official"
          ? tr(
              "Confirm the operation in the form above. This passage is insufficient to apply it automatically.",
              "这段话不足以确定你的目标，请在上方手动选择操作。",
            )
          : tr(
              "This third-party text is a lead. Verify the destination contract or an official policy before preparing funds.",
              "这是外部资料的线索。请核实目标合约或官方规则后再备款。",
            ),
      ),
    );
  $("answer").dataset.state = "done";
  $("answer").dataset.action = action;
  $("answer").dataset.reading = readingMode;
}
function invalidateReader() {
  lastNotice = null;
  reading++;
  foundOp = null;
  foundContract = null;
  delete $("answer").dataset.crosscheck;
  delete $("answer").dataset.state;
  delete $("answer").dataset.action;
  delete $("answer").dataset.reading;
  if (cancelRead) {
    cancelRead();
    cancelRead = null;
    readerWorker?.terminate();
    readerWorker = null;
  }
  $("apply").hidden = true;
  $("correct").hidden = true;
  set("answer", "");
  $("read").disabled = false;
  $("cancel-reader").hidden = true;
}
async function loadPublicNotice(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw Error("url");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) ||
    /\.(local|localhost|internal|test)$/i.test(url.hostname)
  )
    throw Error("url");
  const res = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) throw Error("url");
  const kind = res.headers.get("content-type") || "";
  if (!/text\/(plain|html|markdown)/i.test(kind)) throw Error("url");
  const reader = res.body.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 700000) throw Error("url");
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
  // Strip markup without instantiating a DOM that could fetch remote subresources.
  if (/html/i.test(kind))
    body = body
      .replace(/<(script|style|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|li|h[1-6]|div)>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&");
  return body.slice(0, 12000);
}
async function inferNotice(notice, question, seq) {
  set("answer", tr("Loading the local model…", "正在加载本地模型…"));
  const worker =
    readerWorker ||
    new Worker(new URL("./notice-worker.mjs?v=511965266cf0", import.meta.url), {
      type: "module",
    });
  readerWorker = worker;
  return new Promise((resolve, reject) => {
    let timer;
    const fail = () => {
      clearTimeout(timer);
      worker.terminate();
      if (readerWorker === worker) readerWorker = null;
      reject(Error("model"));
    };
    // Leave time for an active first download; detect a stalled network or inference.
    const renew = () => {
      clearTimeout(timer);
      timer = setTimeout(fail, 120000);
    };
    renew();
    cancelRead = () => {
      clearTimeout(timer);
      reject(Error("cancelled"));
    };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      renew();
      if (seq !== reading) {
        clearTimeout(timer);
        worker.terminate();
        return;
      }
      if (data.error) {
        fail();
      } else if (data.result) {
        clearTimeout(timer);
        cancelRead = null;
        worker.onmessage = null;
        worker.onerror = null;
        resolve(data.result);
      } else if (data.reading)
        set(
          "answer",
          tr(
            "Model is reading the question and the notice…",
            "模型正在比对问题和公告段落…",
          ),
        );
      else if (typeof data.mb === "number")
        set(
          "answer",
          tr("Loading local model · ", "正在加载本地模型 · ") + data.mb + " MB",
        );
    };
    worker.postMessage({ notice, question });
  });
}
async function readNotice(allowSaved = false) {
  invalidateReader();
  const seq = reading,
    source = $("source").value,
    question = $("question").value.trim();
  $("read").disabled = true;
  $("cancel-reader").hidden = false;
  set("answer", tr("Preparing to check the notice…", "正在准备核验公告…"));
  try {
    const { dir } = await evidence;
    const notice =
      source === "official"
        ? dir.data.kraken.evidence.join("\n")
        : ["paste", "example"].includes(source)
          ? $("notice-text").value
          : await loadPublicNotice($("notice-url").value);
    if (seq !== reading) return;
    if (question.length < 5 || !passages(notice).length) throw Error("empty");
    let output,
      readingMode = "live";
    if (allowSaved && source === "example") {
      try {
        output = savedExampleReading(
          releaseEvidence?.examples ?? (await json("./example-readings.json")),
          notice,
          question,
        );
      } catch {
        /* Run local inference if the capture is unavailable. */
      }
      if (seq !== reading) return;
      if (output) readingMode = "recorded";
    }
    if (!output) output = await inferNotice(notice, question, seq);
    if (seq !== reading) return;
    if (!passages(notice).includes(output.line)) throw Error("empty");
    const action = output.action;
    const verb =
      action === "withdraw"
        ? /withdraw/i
        : action === "deposit"
          ? /deposit/i
          : null;
    // A quote about native USDC/trading cannot substantiate a bridged-token cutoff.
    // For the reviewed case the explicit contract, action and date are checked separately.
    const asksOtherChain =
      /arbitrum|optimism|solana|base chain|ethereum mainnet/i.test(question);
    const scope =
      !asksOtherChain &&
      /\b(Kraken|Polygon|USDC)\b/i.test(question) &&
      !/\b(price|trade|trading|sell|buy)\b/i.test(question);
    const explicitBoth =
      /\b(deposit\w* (and|or) withdraw\w*|withdraw\w* (and|or) deposit\w*)\b/i.test(
        question,
      );
    const supported =
      source === "official" &&
      scope &&
      !explicitBoth &&
      verb &&
      verb.test(output.line) &&
      (!/bridg|USDC\.e/i.test(question) || /bridg|USDC\.e/i.test(output.line));
    const external =
      source === "official" || action !== "deposit"
        ? null
        : noticeClaim(notice, output.line);
    let actual;
    if (external) {
      set(
        "answer",
        tr(
          "Reading the market contract to verify the notice…",
          "正在读取市场合约，核实公告说法…",
        ),
      );
      try {
        actual = await readMarket(external.address);
      } catch {
        /* A claim needs independent evidence. */
      }
    }
    if (seq !== reading) return;
    lastNotice = {
      readingMode,
      source,
      notice,
      supported,
      action,
      line: output.line,
      external,
      actual,
    };
    renderNotice(lastNotice);
  } catch (e) {
    if (seq !== reading) return;
    const msg =
      e.message === "empty"
        ? [
            "Add a question and at least one full sentence from the notice.",
            "请填写问题，并至少粘贴一整句公告。",
          ]
        : e.message === "model"
          ? [
              "The model could not run in this browser. You can still verify a destination above.",
              "模型未能在这个浏览器运行，仍可在上方核实目标。",
            ]
          : [
              "Could not read this URL. Many sites block browser access; choose Paste another notice and paste the text.",
              "无法读取该网址。部分网站限制跨域访问，可切换到粘贴公告正文。",
            ];
    set("answer", tr(...msg));
    $("answer").dataset.state = "error";
  } finally {
    if (seq === reading) {
      $("read").disabled = false;
      $("cancel-reader").hidden = true;
      cancelRead = null;
    }
  }
}
$("read").onclick = () => readNotice();

$("cancel-reader").onclick = () => {
  invalidateReader();
  set("answer", tr("Reading cancelled.", "已取消阅读。"));
};
$("apply").onclick = () => {
  if (!foundOp) return;
  if (foundOp === "contract" && foundContract) {
    $("target").value = "contract";
    $("contract").value = foundContract.address;
    expectedContract = foundContract.version;
    formFields();
    check(true, expectedContract);
    $("result").scrollIntoView({ block: "center" });
    return;
  }
  $("target").value = "kraken";
  $("action").value = foundOp;
  formFields();
  check();
  $("result").scrollIntoView({ block: "center" });
};
function start() {
  localize();
  if (["kraken", "compound", "contract"].includes(params.get("target")))
    $("target").value = params.get("target");
  if (params.get("action") === "withdraw") $("action").value = "withdraw";
  if (validDate(params.get("date") || "")) $("day").value = params.get("date");
  formFields();
  showWallet();
  noticeFields();
  check(false);
}
$("target").onchange = () => chooseDestination($("target").value);
for (const key of ["kraken", "compound"])
  $("route-" + key).onclick = () => chooseDestination(key);
$("inspect-contract").onclick = () => check();
for (const id of ["action", "day", "amount", "contract"]) {
  $(id).addEventListener(id === "action" ? "change" : "input", () => {
    if (id === "contract") expectedContract = null;
    ++generation;
    last = null;
    views = null;
    renderCards();
    $("practice").hidden = true;
    set("receipt", "");
    set("sources", "");
    delete $("result").dataset.state;
    set("result", "");
    set("status", tr("Checking", "正在核对"));
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => check(), 350);
  });
}
function loadExample(run) {
  $("source").value = "example";
  $("source").dispatchEvent(new Event("change"));
  if (run) {
    readNotice(true);
    $("answer").focus({ preventScroll: true });
    $("answer").scrollIntoView({ block: "start" });
  } else {
    $("reader").scrollIntoView({ block: "start" });
    $("read").focus({ preventScroll: true });
  }
}
$("challenge").onclick = () => loadExample(true);
$("load-example").onclick = () => loadExample(false);
$("correct").onclick = () => {
  if (
    $("source").value !== "example" ||
    $("notice-text").value !== exampleNotice
  )
    return;
  $("notice-text").value = exampleNotice.replace(
    "native USDC only",
    "bridged USDC.e only",
  );
  readNotice(lastNotice?.readingMode === "recorded");
};
for (const id of ["source", "question", "notice-text", "notice-url"]) {
  $(id).addEventListener(
    $(id).tagName === "SELECT" ? "change" : "input",
    () => {
      invalidateReader();
      if (id === "source" && $("source").value === "example") {
        $("notice-text").value = exampleNotice;
        $("question").value =
          "Which USDC does this Polygon market accept for deposits?";
      }
      if (id === "source" && $("source").value === "official") {
        $("question").value =
          "Can I still withdraw bridged USDC.e from Kraken on Polygon?";
      }
      delete $("answer").dataset.crosscheck;
      delete $("answer").dataset.state;
      delete $("answer").dataset.action;
      delete $("answer").dataset.reading;
      noticeFields();
    },
  );
}
$("check").onclick = () => check();
$("lang").onclick = () => {
  zh = !zh;
  localize();
  if (lastNotice) renderNotice(lastNotice);
  showWallet();
  renderCards();
  if (views) showSelection();
  const url = new URL(location.href);
  url.searchParams.set("lang", zh ? "zh" : "en");
  history.replaceState(null, "", url);
};
$("open-film").onclick = (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  $("film-dialog").showModal();
  const player = $("film");
  player.src = event.currentTarget.href;
  player.play().catch(() => {});
};
$("film-dialog").addEventListener("close", () => {
  const player = $("film");
  player.pause();
  player.removeAttribute("src");
  player.load();
});
start();
