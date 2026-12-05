import {
  assets,
  assetKey,
  compound,
  krakenPolicy,
  marketPolicy,
  marketAddress,
  plan,
  units,
  validDate,
  withQuote,
} from "./core.mjs?v=fe943654601c";
import {
  directoryURL,
  verifyDirectory,
  readIdentity,
  readMarket,
  readQuote,
  matchingQuote,
} from "./network.mjs?v=fe943654601c";

export function verifyTokens(directory, identity) {
  verifyDirectory(directory, identity);
  if (
    directory.data.chain !== 137 ||
    Object.keys(assets).some(
      (key) => directory.data.tokens[key]?.address !== assets[key].address,
    )
  )
    throw Error("identity");
  return directory;
}

export async function inspectDestinations(
  input,
  release,
  fetchJSON,
  services = { readIdentity, readMarket, readQuote },
) {
  const { live, day, action, amount, bal, custom, expected } = input;
  const { dir, snap } = release;
  const markets = new Map();
  const quotes = new Map();

  async function identityAndRules() {
    if (live) {
      let identity;
      try {
        identity = await services.readIdentity();
      } catch (error) {
        if (error.authoritative) throw error;
      }
      if (identity) {
        if (identity.endpoint !== snap.identity.endpoint)
          throw Error("identity");
        const card = await fetchJSON(identity.endpoint);
        if (
          card.name !== "commontab.eth" ||
          card.assetDirectory !== directoryURL ||
          card.signer?.toLowerCase() !== identity.signer.toLowerCase()
        )
          throw Error("identity");
        const trusted = await fetchJSON(card.assetDirectory);
        return {
          identity,
          idMode: "live",
          trusted: verifyTokens(trusted, identity),
        };
      }
    }
    return {
      identity: snap.identity,
      idMode: "recorded",
      trusted: verifyTokens(dir, snap.identity),
    };
  }

  async function marketAt(address) {
    if (live) {
      try {
        return {
          sourceRead: await services.readMarket(address),
          marketMode: "live",
        };
      } catch (error) {
        if (error.authoritative)
          return { policy: { kind: "unknown", reason: "unsupported" } };
      }
    }
    if (address.toLowerCase() === snap.market.address.toLowerCase())
      return { sourceRead: snap.market, marketMode: "recorded" };
    return { policy: { kind: "unknown", reason: live ? "rpc" : "before" } };
  }
  function marketOnce(address) {
    const key = address.toLowerCase();
    if (!markets.has(key)) markets.set(key, marketAt(address));
    return markets.get(key);
  }
  async function quoteFor(r) {
    if (live) {
      try {
        return {
          q: await services.readQuote(r.from, r.out, r.shortfall),
          quoteMode: "live",
        };
      } catch (error) {
        if (error.authoritative) return {};
      }
    }
    return {
      q: matchingQuote(snap, r.from, r.out, r.shortfall),
      quoteMode: "recorded",
    };
  }

  const rules = identityAndRules();
  async function inspect(target) {
    const addr = target === "contract" ? marketAddress(custom) : compound;
    const [signed, lookup] = await Promise.all([
      rules,
      target === "kraken" || !addr ? {} : marketOnce(addr),
    ]);
    const { identity, idMode, trusted } = signed;
    if (target === "contract" && !addr) return { error: "address" };
    if (target === "kraken" && !validDate(day)) return { error: "date" };
    const { sourceRead, marketMode } = lookup;
    let policy;
    if (target === "kraken")
      policy = krakenPolicy(trusted.data.kraken, day, action);
    else policy = lookup.policy || marketPolicy(sourceRead);
    if (
      target === "contract" &&
      expected &&
      (!sourceRead ||
        marketMode !== "live" ||
        assetKey(sourceRead.asset) !== expected)
    )
      policy = { kind: "unknown", reason: "conflict" };
    let result;
    try {
      if (policy.kind !== "withdraw" && !units(amount))
        return { error: "amount" };
      result = plan(policy, bal, amount);
    } catch {
      return { error: "amount" };
    }
    let quoteMode;
    if (result.status === "quote") {
      const key = [result.from, result.out, String(result.shortfall)].join("/");
      if (!quotes.has(key)) quotes.set(key, quoteFor(result));
      const quote = await quotes.get(key);
      quoteMode = quote.quoteMode;
      result = quote.q
        ? withQuote(result, quote.q)
        : { ...result, status: "review", reason: "quote" };
    }
    return {
      target,
      result,
      policy,
      sourceRead,
      identity,
      idMode,
      marketMode,
      quoteMode,
      live,
      action,
      day,
      bal,
    };
  }

  const targets =
    custom !== null && custom !== undefined
      ? ["kraken", "compound", "contract"]
      : ["kraken", "compound"];
  const rows = await Promise.all(
    targets.map(async (target) => [target, await inspect(target)]),
  );
  return Object.fromEntries(rows);
}

// Preserve full onchain quantities as decimal strings, so an auditor can reproduce the decision.
export function evidenceReport(view, targetAmount, walletSource, rehearsal) {
  const report = {
    schema: "tokenfit-evidence/1",
    network: "Polygon PoS",
    tokenDecimals: 6,
    targetAmountTokens: targetAmount,
    destination: view.target,
    operation: view.target === "kraken" ? view.action : "supply",
    krakenPolicyDate: view.target === "kraken" ? view.day : undefined,
    wallet: {
      source: walletSource.mode,
      block: walletSource.block,
      balancesTokens: view.bal,
    },
    directory: {
      name: "commontab.eth",
      chain: "Sepolia",
      mode: view.idMode,
      ...view.identity,
    },
    policy: view.policy,
    market: view.sourceRead
      ? { mode: view.marketMode, ...view.sourceRead }
      : undefined,
    decision: view.result,
    quoteMode: view.quoteMode,
    rehearsal: rehearsal || undefined,
  };
  return JSON.stringify(
    report,
    (_, value) => (typeof value === "bigint" ? String(value) : value),
    2,
  );
}
