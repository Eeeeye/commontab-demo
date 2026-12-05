// Token quantities never pass through binary floating point.
export const assets = {
  native: {
    symbol: "USDC",
    address: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
  },
  bridged: {
    symbol: "USDC.e",
    address: "0x2791bca1f2de4661ed88a30c99a7a9449aa84174",
  },
};
export const compound = "0xF25212E676D1F7F89Cd72fFEe66158f541246445";
export const urls = {
  circle:
    "https://www.circle.com/blog/native-usdc-now-available-on-polygon-pos",
  kraken:
    "https://support.kraken.com/articles/usdce-support-ending-arbitrum-optimism-polygon",
  compound:
    "https://github.com/compound-finance/comet/blob/main/deployments/polygon/usdc/roots.json",
  uniswap:
    "https://developers.uniswap.org/docs/protocols/v3/deployments/v3-polygon-deployments",
};
export function units(value) {
  const s = String(value).trim();
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(s)) throw Error("amount");
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * 1000000n + BigInt(frac.padEnd(6, "0"));
}
export function quantity(n) {
  const value = BigInt(n);
  const frac = String(value % 1000000n)
    .padStart(6, "0")
    .replace(/0+$/, "");
  return String(value / 1000000n) + (frac ? "." + frac : "");
}
export function assetKey(address) {
  return Object.keys(assets).find(
    (k) => assets[k].address === address?.toLowerCase(),
  );
}
export function validDate(value) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function krakenPolicy(policy, day, action) {
  if (
    !validDate(day) ||
    day < policy.published ||
    !["deposit", "withdraw"].includes(action)
  ) {
    return { kind: "unknown", reason: "date" };
  }
  const cutoff = policy[action];
  return {
    kind: action === "withdraw" ? "withdraw" : "assets",
    accepted: day < cutoff ? ["native", "bridged"] : ["native"],
    cutoff,
  };
}
export function marketPolicy(read) {
  if (read.paused === true) return { kind: "unknown", reason: "paused" };
  const key = assetKey(read.asset);
  return key
    ? { kind: "assets", accepted: [key] }
    : { kind: "unknown", reason: "asset" };
}
export function plan(policy, wallet, amount) {
  if (policy.kind === "unknown")
    return { status: "review", reason: policy.reason };
  if (policy.kind === "withdraw")
    return { status: "withdraw", accepted: policy.accepted };
  const wanted = units(amount);
  if (wanted <= 0n || !policy.accepted.length) throw Error("amount");
  const balances = {
    native: units(wallet.native),
    bridged: units(wallet.bridged),
  };
  const ready = policy.accepted.find((k) => balances[k] >= wanted);
  if (ready) return { status: "direct", out: ready, amount: wanted };
  // A venue accepting either token may require separate deposits. The demo prepares one transfer.
  const out = policy.accepted.reduce((a, b) =>
    balances[a] >= balances[b] ? a : b,
  );
  const from = out === "native" ? "bridged" : "native";
  return {
    status: "quote",
    from,
    out,
    shortfall: wanted - balances[out],
    amount: wanted,
    balanceIn: balances[from],
  };
}
export function withQuote(plan, quote) {
  if (
    plan.status !== "quote" ||
    plan.from !== quote.from ||
    plan.out !== quote.out ||
    BigInt(quote.amountOut) !== plan.shortfall ||
    BigInt(quote.amountIn) <= 0n
  )
    throw Error("quote mismatch");
  const input = BigInt(quote.amountIn);
  const maxIn = (input * 10050n + 9999n) / 10000n;
  return {
    ...plan,
    status: maxIn <= plan.balanceIn ? "convert" : "short",
    input,
    maxIn,
    quote,
  };
}
export function rehearse(result, wallet) {
  if (result.status !== "convert" || units(wallet[result.from]) < result.maxIn)
    throw Error("balance");
  return {
    ...wallet,
    [result.from]: quantity(units(wallet[result.from]) - result.input),
    [result.out]: quantity(units(wallet[result.out]) + result.shortfall),
  };
}
export function marketAddress(input) {
  const s = String(input).trim();
  if (/^0x[\da-f]{40}$/i.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.origin !== "https://polygonscan.com" || u.username || u.password)
      return null;
    return u.pathname.match(/^\/address\/(0x[\da-f]{40})\/?$/i)?.[1] || null;
  } catch {
    return null;
  }
}
export function passages(input) {
  return String(input)
    .slice(0, 12000)
    .replace(/\r/g, "")
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((x) => x.trim())
    .filter((x) => x.length > 12)
    .map((x) => x.slice(0, 440))
    .slice(0, 32);
}
export function shortlist(lines, question) {
  const vocab = (text) =>
    text
      .toLowerCase()
      .replace(/withdraw\w*/g, "withdraw")
      .replace(/deposit\w*/g, "deposit")
      .replace(/bridg\w*|usdc\.e/g, "bridged")
      .match(/[a-z0-9]{3,}/g) || [];
  const words = new Set(vocab(question));
  return lines
    .map((line, i) => ({
      line,
      i,
      score: [...new Set(vocab(line))].filter((w) => words.has(w)).length,
    }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, 4);
}

// A proposed intent can be applied only when the retrieved evidence supports its direction.
export function groundedOperation(question, passage, proposed) {
  function directions(text) {
    const deposit =
      /\bdeposit\w*|\b(?:send|move|put)\b.{0,30}\b(?:into|to Kraken)\b/i.test(
        text,
      );
    const withdrawal =
      /\bwithdraw\w*|\b(?:pull|take|get)\b.{0,22}\b(?:out|back)\b/i.test(text);
    return { deposit, withdraw: withdrawal };
  }
  const ask = directions(question),
    evidence = directions(passage);
  if (ask.deposit !== ask.withdraw) {
    const requested = ask.deposit ? "deposit" : "withdraw";
    return evidence[requested] ? requested : "unknown";
  }
  if (ask.deposit && ask.withdraw) return "unknown";
  return evidence[proposed] ? proposed : "unknown";
}

// Limit the external-claim cross-check to a current, explicit version bound to one Polygon contract.
export function noticeClaim(notice, line) {
  if (
    !/\bPolygon\b/i.test(notice) ||
    !/\bdeposit\w*\b/i.test(line) ||
    /\b(not|no|never|until|after|before|from now|might|will|may|if|paused|disabled|unsupported|except|instead)\b/i.test(
      line,
    ) ||
    !/\b(accept\w*|support\w*|require\w*)\b/i.test(line)
  )
    return null;
  const addresses = [
    ...new Set(
      (notice.match(/\b0x[\da-fA-F]{40}\b/g) || []).map((x) => x.toLowerCase()),
    ),
  ];
  if (
    addresses.length !== 1 ||
    !passesTargetBinding(notice, line, addresses[0])
  )
    return null;
  const native = /\bnative\s+USDC\b/i.test(line),
    bridged = /USDC\.e\b|\bbridged\s+USDC\b/i.test(line);
  if (native === bridged) return null;
  const other = passages(notice).filter(
    (p) => p !== line && /\bdeposit\w*|\baccept\w*|\bsupport\w*/i.test(p),
  );
  if (other.some((p) => /USDC|suspend|pause|halt/i.test(p))) return null;
  return { address: addresses[0], version: native ? "native" : "bridged" };
}
function passesTargetBinding(notice, line, address) {
  if (line.toLowerCase().includes(address)) return true;
  const sentences = passages(notice),
    i = sentences.indexOf(line);
  return (
    i > 0 &&
    sentences[i - 1].toLowerCase().includes(address) &&
    /\b(vault|market|contract)\b/i.test(sentences[i - 1])
  );
}

export function savedExampleReading(capture, notice, question) {
  if (capture?.model !== "flan-t5-small" || !Array.isArray(capture.readings))
    return null;
  const row = capture.readings.find(
    (entry) => entry.notice === notice && entry.question === question,
  );
  if (
    !row ||
    !passages(notice).includes(row.line) ||
    !["deposit", "withdraw"].includes(row.action) ||
    groundedOperation(question, row.line, row.action) !== row.action
  )
    return null;
  return { line: row.line, action: row.action };
}
