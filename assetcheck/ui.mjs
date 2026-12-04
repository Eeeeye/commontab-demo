import {
  assets,
  urls,
  compound,
  units,
  quantity,
  validDate,
  assetKey,
  krakenPolicy,
  marketPolicy,
  plan,
  withQuote,
  rehearse,
  marketAddress,
  passages,
  noticeClaim,
} from "./core.mjs";
import {
  directoryURL,
  verifyDirectory,
  readIdentity,
  readMarket,
  readQuote,
  matchingQuote,
} from "./network.mjs";
import { simulateSwap } from "./rehearsal.mjs";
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
  const kraken = $("target").value === "kraken",
    withdraw = kraken && $("action").value === "withdraw";
  $("kraken-fields").hidden = !kraken;
  $("contract-fields").hidden = $("target").value !== "contract";
  $("amount-row").hidden = withdraw;
  for (const id of ["bridged", "native"]) $(id).disabled = withdraw;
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
const evidence = Promise.all([
  json("./directory.json"),
  json("./chain-evidence.json"),
  json("../merchant.json"),
]).then(([dir, snap, card]) => {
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
const wallet = () => ({
  bridged: $("bridged").value,
  native: $("native").value,
});
function clearResult() {
  ++generation;
  last = null;
  $("result").removeAttribute("data-state");
  set("result", "");
  set("receipt", "");
  set("sources", "");
  $("practice").hidden = true;
  set("status", tr("Ready", "待检查"));
  $("result").append(
    node("h3", tr("Ready to check", "可以开始检查了")),
    node(
      "p",
      tr(
        "Run the check to compare the destination with your balances.",
        "点击检查，对照目标要求和钱包余额。",
      ),
    ),
  );
  $("check").disabled = false;
}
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
        " from the practice wallet without a swap.",
      "试玩钱包已有足额的 " + quantity(r.amount) + "，可以省掉兑换。",
    );
  if (r.status === "convert")
    next = tr(
      "Only the missing amount is quoted. The rest of the practice wallet stays where it is.",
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
      "计入 0.5% 价格余量后，需要的 " + symbol(r.from) + " 超出了试玩余额。",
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
  details.open = true;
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
        "Use “Check compatibility” for a fresh onchain quote. Gas is separate.",
        "点击“检查能否使用”可读取最新链上报价，Gas 另计。",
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
      $("target").value = target === "kraken" ? "compound" : "kraken";
      $("action").value = "deposit";
      formFields();
      check();
    };
    refs.append(compare);
  }
  details.append(refs);
  $("sources").replaceChildren(details);
}
async function check(live = true, expected = null) {
  const seq = ++generation;
  const target = $("target").value,
    action = $("action").value,
    day = $("day").value,
    amount = $("amount").value,
    bal = wallet();
  $("check").disabled = true;
  $("practice").hidden = true;
  last = null;
  set("receipt", "");
  set("sources", "");
  $("result").removeAttribute("data-state");
  set("status", tr("Checking", "正在核对"));
  set(
    "result",
    tr(
      "Reading the destination and verifying sources…",
      "正在核对目标与资料来源…",
    ),
  );
  try {
    const { dir, snap } = await evidence;
    let trusted = dir;
    const addr =
      target === "contract" ? marketAddress($("contract").value) : compound;
    if (target === "contract" && !addr) throw Error("address");
    if (target === "kraken" && !validDate(day)) throw Error("date");
    if (target !== "kraken" || action !== "withdraw") {
      if (!units(amount)) throw Error("amount");
      units(bal.native);
      units(bal.bridged);
    }
    let identity = snap.identity,
      idMode = "recorded";
    let policy,
      sourceRead,
      marketMode = "recorded",
      quoteMode = "recorded";
    // A live disagreement stops the check. Only an unavailable RPC permits the labeled replay.
    const identityTask = (async () => {
      if (live) {
        try {
          identity = await readIdentity();
          idMode = "live";
        } catch (e) {
          if (e.authoritative) throw e;
        }
      }
      if (idMode === "live") {
        if (identity.endpoint !== snap.identity.endpoint)
          throw Error("identity");
        const card = await json(identity.endpoint);
        if (
          card.name !== "commontab.eth" ||
          card.assetDirectory !== directoryURL ||
          card.signer?.toLowerCase() !== identity.signer.toLowerCase()
        )
          throw Error("identity");
        trusted = await json(card.assetDirectory);
      }
      verifyDirectory(trusted, identity);
      if (
        trusted.data.chain !== 137 ||
        Object.keys(assets).some(
          (k) => trusted.data.tokens[k].address !== assets[k].address,
        )
      )
        throw Error("identity");
    })();
    const targetTask = (async () => {
      if (target === "kraken") return;
      const known = addr.toLowerCase() === snap.market.address.toLowerCase();
      if (live) {
        try {
          sourceRead = await readMarket(addr);
          marketMode = "live";
        } catch (e) {
          if (e.authoritative) {
            policy = { kind: "unknown", reason: "unsupported" };
            return;
          }
        }
      }
      if (!sourceRead && known) sourceRead = snap.market;
      policy = sourceRead
        ? marketPolicy(sourceRead)
        : { kind: "unknown", reason: live ? "rpc" : "before" };
    })();
    await Promise.all([identityTask, targetTask]);
    if (target === "kraken")
      policy = krakenPolicy(trusted.data.kraken, day, action);
    if (
      expected &&
      (!sourceRead ||
        marketMode !== "live" ||
        assetKey(sourceRead.asset) !== expected)
    )
      policy = { kind: "unknown", reason: "conflict" };
    let result = plan(policy, bal, amount);
    if (result.status === "quote") {
      let q,
        blocked = false;
      if (live)
        try {
          q = await readQuote(result.from, result.out, result.shortfall);
          quoteMode = "live";
        } catch (e) {
          blocked = !!e.authoritative;
        }
      if (!q && !blocked)
        q = matchingQuote(snap, result.from, result.out, result.shortfall);
      result = q ? withQuote(result, q) : { status: "review", reason: "quote" };
    }
    if (seq !== generation) return;
    last = {
      result,
      identity,
      idMode,
      policy,
      target,
      sourceRead,
      marketMode,
      quoteMode,
      live,
      action,
      day,
      bal,
    };
    outcome(last);
  } catch (e) {
    if (seq !== generation) return;
    const errors = {
      amount: [
        "Enter a positive target and non-negative balances, with up to six decimals.",
        "目标数量须大于零，余额须大于等于零，最多六位小数。",
      ],
      address: [
        "Enter a Polygon contract address or a PolygonScan address link.",
        "请填写 Polygon 合约地址或 PolygonScan 地址链接。",
      ],
      date: ["Choose a valid date.", "请选择有效日期。"],
    };
    $("result").dataset.state = "error";
    set("status", tr("Check stopped", "已停止"));
    set(
      "result",
      tr(
        ...(errors[e.message] || [
          "The signed directory or its ENS identity could not be verified. Reload to retry.",
          "未能验证签名目录及其 ENS 身份。请刷新再试。",
        ]),
      ),
    );
  } finally {
    if (seq === generation) $("check").disabled = false;
  }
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
      const box = node("div", "");
      box.className = "receipt";
      box.dataset.proof = mode || "estimate";
      const tag =
        mode === "live"
          ? tr("Router simulation verified", "路由合约模拟已核实")
          : mode === "saved"
            ? tr("Recorded router simulation", "已记录的路由合约模拟")
            : tr("Balance estimate only", "仅余额估算");
      box.append(
        node("b", tag),
        node(
          "p",
          proof
            ? quantity(proof.after.native) +
                " USDC  ·  " +
                quantity(proof.after.bridged) +
                " USDC.e"
            : after.native + " USDC  ·  " + after.bridged + " USDC.e",
        ),
      );
      if (proof)
        box.append(
          node(
            "p",
            tr(
              "Exact output and both wallet balances verified at block ",
              "已核对精确到账数量和两种代币余额，所用区块 ",
            ),
          ),
          link("#" + proof.block, blockLink(137, proof.block)),
        );
      else
        box.append(
          node(
            "p",
            tr(
              "The RPC did not verify execution for these inputs.",
              "节点未能验证这组输入的兑换执行结果。",
            ),
          ),
        );
      box.append(
        node(
          "p",
          tr(
            "Practice balances only. No funds sent to Kraken or Compound.",
            "仅使用试玩余额，未向 Kraken 或 Compound 转入资金。",
          ),
        ),
      );
      $("receipt").replaceChildren(box);
      $("practice").hidden = true;
    }
    $("practice").disabled = false;
  }
};
function invalidateReader() {
  reading++;
  foundOp = null;
  foundContract = null;
  delete $("answer").dataset.crosscheck;
  delete $("answer").dataset.state;
  delete $("answer").dataset.action;
  if (cancelRead) {
    cancelRead();
    cancelRead = null;
  }
  $("apply").hidden = true;
  set("answer", "");
  $("read").disabled = false;
  if (readerWorker) {
    readerWorker.terminate();
    readerWorker = null;
  }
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
$("read").onclick = async () => {
  invalidateReader();
  const seq = reading,
    source = $("source").value,
    question = $("question").value.trim();
  $("read").disabled = true;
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
    set("answer", tr("Loading the local model…", "正在加载本地模型…"));
    const worker = new Worker(new URL("./notice-worker.mjs", import.meta.url), {
      type: "module",
    });
    readerWorker = worker;
    const output = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.terminate();
        reject(Error("model"));
      }, 180000);
      cancelRead = () => {
        clearTimeout(timer);
        reject(Error("cancelled"));
      };
      worker.onerror = () => {
        clearTimeout(timer);
        reject(Error("model"));
      };
      worker.onmessage = ({ data }) => {
        if (seq !== reading) {
          clearTimeout(timer);
          worker.terminate();
          return;
        }
        if (data.error) {
          clearTimeout(timer);
          reject(Error("model"));
        } else if (data.result) {
          clearTimeout(timer);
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
            tr("Loading local model · ", "正在加载本地模型 · ") +
              data.mb +
              " MB",
          );
      };
      worker.postMessage({ notice, question });
    });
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
    const names = {
      deposit: tr("deposit", "充值"),
      withdraw: tr("withdrawal", "提现"),
      unknown: tr("unclear", "待澄清"),
    };
    const para = node(
      "p",
      tr("Passage selected by FLAN-T5", "FLAN-T5 选出的段落"),
    );
    para.append(node("br", ""), node("strong", output.line));
    $("answer").replaceChildren(para);
    $("answer").append(
      node(
        "p",
        tr(
          "Operation supported by the passage: ",
          "结合问题和段落核实的操作为 ",
        ) +
          names[action] +
          ".",
      ),
    );
    const external =
      source === "official" || action !== "deposit"
        ? null
        : noticeClaim(notice, output.line);
    if (external) {
      const readingNote = node(
        "p",
        tr(
          "Checking the claim against the market contract…",
          "正在用市场合约交叉核对公告…",
        ),
      );
      $("answer").append(readingNote);
      let actual;
      try {
        actual = await readMarket(external.address);
      } catch {
        /* The notice alone cannot authorize a plan. */
      }
      if (seq !== reading) return;
      if (!actual) {
        readingNote.textContent = tr(
          "Hold. The contract could not confirm this claim.",
          "暂停。未能从合约核实这项说法。",
        );
      } else {
        const key = assetKey(actual.asset),
          sym = key ? assets[key].symbol : actual.asset;
        const matches = key === external.version && actual.paused !== true;
        readingNote.textContent = matches
          ? tr(
              "The contract agrees. Its underlying asset is " + sym + ".",
              "和合约一致，底层资产为 " + sym + "。",
            )
          : tr(
              "Hold. The notice says " +
                assets[external.version].symbol +
                ". The contract reports " +
                sym +
                (actual.paused ? " and supply is paused" : "") +
                ".",
              "暂停。公告称可存 " +
                assets[external.version].symbol +
                "，合约实际返回 " +
                sym +
                (actual.paused ? "，且市场已暂停存入" : "") +
                "。",
            );
        readingNote.append(
          " ",
          link(
            actual.method + " · #" + actual.block,
            blockLink(137, actual.block),
          ),
        );
        $("answer").dataset.crosscheck = matches ? "match" : "hold";
        if (matches) {
          foundOp = "contract";
          foundContract = external;
          $("apply").hidden = false;
        }
      }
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
      readerWorker?.terminate();
      readerWorker = null;
      cancelRead = null;
    }
  }
};
$("apply").onclick = () => {
  if (!foundOp) return;
  if (foundOp === "contract" && foundContract) {
    $("target").value = "contract";
    $("contract").value = foundContract.address;
    formFields();
    check(true, foundContract.version);
    $("result").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  $("target").value = "kraken";
  $("action").value = foundOp;
  formFields();
  check();
  $("result").scrollIntoView({ behavior: "smooth", block: "center" });
};
function start() {
  localize();
  if (["kraken", "compound", "contract"].includes(params.get("target")))
    $("target").value = params.get("target");
  if (params.get("action") === "withdraw") $("action").value = "withdraw";
  if (validDate(params.get("date") || "")) $("day").value = params.get("date");
  formFields();
  noticeFields();
  check(false);
}
for (const id of [
  "target",
  "action",
  "day",
  "amount",
  "bridged",
  "native",
  "contract",
]) {
  $(id).addEventListener(
    $(id).tagName === "SELECT" ? "change" : "input",
    () => {
      formFields();
      clearResult();
    },
  );
}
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
      noticeFields();
    },
  );
}
$("check").onclick = () => check();
$("lang").onclick = () => {
  zh = !zh;
  localize();
  invalidateReader();
  if (last) outcome(last);
  else clearResult();
  const url = new URL(location.href);
  url.searchParams.set("lang", zh ? "zh" : "en");
  history.replaceState(null, "", url);
};
start();
