import {
  Interface,
  getAddress,
  ZeroAddress,
  dnsEncode,
  ensNormalize,
  namehash,
  keccak256,
  toUtf8Bytes,
  verifyTypedData,
} from "ethers";
import { assets } from "./core.mjs?v=423c6776fe9b";
export const identityName = "commontab.eth";
const resolv = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe";
const quoter = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";
export const rpcs = {
  137: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"],
  11155111: [
    "https://ethereum-sepolia-rpc.publicnode.com",
    "https://sepolia.drpc.org",
  ],
};
const universal = new Interface([
  "function resolve(bytes,bytes) view returns(bytes,address)",
]);
const records = new Interface([
  "function addr(bytes32) view returns(address)",
  "function text(bytes32,string) view returns(string)",
]);
const market = new Interface([
  "function baseToken() view returns(address)",
  "function asset() view returns(address)",
  "function isSupplyPaused() view returns(bool)",
]);
const pricing = new Interface([
  "function quoteExactOutputSingle((address tokenIn,address tokenOut,uint256 amount,uint24 fee,uint160 sqrtPriceLimitX96)) returns(uint256,uint160,uint32,uint256)",
]);
export const domain = {
  name: "TokenFit destination directory",
  version: "1",
  chainId: 11155111,
};
export const types = {
  Directory: [
    { name: "name", type: "string" },
    { name: "location", type: "string" },
    { name: "contentHash", type: "bytes32" },
  ],
};
export function publisherName(raw) {
  try {
    const name = ensNormalize(String(raw).trim());
    if (name.endsWith(".eth") && name.length <= 255) return name;
  } catch {}
  throw Error("name");
}

export function publicHTTPS(raw) {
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
  return url.href;
}

// The resolver selects the card. The EIP-712 signature binds the name and
// the directory's exact URL, so moving that directory requires a new signature.
export function bindDirectory(identity, card) {
  const name = publisherName(identity.name);
  if (
    card?.name !== name ||
    !identity.signer ||
    identity.signer === ZeroAddress ||
    card.signer?.toLowerCase() !== identity.signer.toLowerCase()
  )
    throw Error("identity");
  return {
    ...identity,
    name,
    endpoint: publicHTTPS(identity.endpoint),
    assetDirectory: publicHTTPS(card.assetDirectory),
  };
}

export function typedValue(data, identity) {
  return {
    name: publisherName(identity.name),
    location: publicHTTPS(identity.assetDirectory),
    contentHash: keccak256(toUtf8Bytes(JSON.stringify(data))),
  };
}
export function verifyDirectory(directory, identity) {
  const signer = verifyTypedData(
    domain,
    types,
    typedValue(directory.data, identity),
    directory.signature,
  );
  if (signer.toLowerCase() !== identity.signer.toLowerCase())
    throw Error("identity");
  return signer;
}
export async function rpcCall(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(5500),
  });
  if (!res.ok) throw Error("RPC " + res.status);
  const data = await res.json();
  if (data.error || data.result == null) {
    const error = Error(data.error?.message || "No RPC result");
    error.rpcCode = data.error?.code;
    throw error;
  }
  return data.result;
}
export async function atHead(chain, fn) {
  for (const url of rpcs[chain]) {
    try {
      const [id, block] = await Promise.all([
        rpcCall(url, "eth_chainId", []),
        rpcCall(url, "eth_getBlockByNumber", ["latest", false]),
      ]);
      if (Number(id) !== chain) throw Error("Wrong chain");
      const call = (to, data) =>
        rpcCall(url, "eth_call", [{ to, data }, block.number]);
      return {
        ...(await fn(call)),
        block: Number(block.number),
        time: new Date(Number(block.timestamp) * 1000).toISOString(),
        chain,
      };
    } catch (error) {
      if (error.authoritative) throw error;
      if (url === rpcs[chain].at(-1)) throw error;
    }
  }
}
export function readIdentity(rawName = identityName) {
  const name = publisherName(rawName);
  return atHead(11155111, async (call) => {
    const node = namehash(name);
    async function resolve(method, args) {
      const encoded = universal.encodeFunctionData("resolve", [
        dnsEncode(name),
        records.encodeFunctionData(method, args),
      ]);
      try {
        const [inner, resolver] = universal.decodeFunctionResult(
          "resolve",
          await call(resolv, encoded),
        );
        return {
          value: records.decodeFunctionResult(method, inner)[0],
          resolver,
        };
      } catch (e) {
        if (isRevert(e) || e.code === "BAD_DATA")
          throw Object.assign(Error("records"), { authoritative: true });
        throw e;
      }
    }
    const [signer, endpoint] = await Promise.all([
      resolve("addr", [node]),
      resolve("text", [node, "agent-endpoint[web]"]),
    ]);
    if (
      signer.value === ZeroAddress ||
      !endpoint.value ||
      signer.resolver !== endpoint.resolver
    )
      throw Object.assign(Error("records"), { authoritative: true });
    return {
      name,
      signer: signer.value,
      endpoint: endpoint.value,
      resolver: endpoint.resolver,
    };
  });
}
function isRevert(error) {
  return (
    error.rpcCode === 3 ||
    /revert|execution error|invalid opcode/i.test(error.message)
  );
}
export function readMarket(address) {
  return atHead(137, async (call) => {
    const get = async (key) => {
      const raw = await call(address, market.encodeFunctionData(key));
      if (!raw || raw === "0x") return null;
      return market.decodeFunctionResult(key, raw)[0];
    };
    // Some vaults implement multiple interfaces. Conflicting answers require review.
    async function optional(key) {
      try {
        return await get(key);
      } catch (e) {
        if (isRevert(e)) return null;
        throw e;
      }
    }
    const [base, vault] = await Promise.all([
      optional("baseToken"),
      optional("asset"),
    ]);
    if (
      (!base && !vault) ||
      (base && vault && base.toLowerCase() !== vault.toLowerCase())
    ) {
      throw Object.assign(Error("unsupported"), { authoritative: true });
    }
    const paused = base ? await optional("isSupplyPaused") : null;
    return {
      address,
      asset: base || vault,
      method: base ? "baseToken()" : "asset()",
      paused,
    };
  });
}
export function readQuote(from, out, amountOut) {
  return atHead(137, async (call) => {
    const rows = await Promise.all(
      [100, 500, 3000, 10000].map(async (fee) => {
        try {
          const data = pricing.encodeFunctionData("quoteExactOutputSingle", [
            [assets[from].address, assets[out].address, amountOut, fee, 0],
          ]);
          const [input] = pricing.decodeFunctionResult(
            "quoteExactOutputSingle",
            await call(quoter, data),
          );
          return input > 0n ? { fee, amountIn: String(input) } : null;
        } catch (e) {
          if (isRevert(e)) return null;
          throw e;
        }
      }),
    );
    const found = rows
      .filter(Boolean)
      .sort((a, b) =>
        BigInt(a.amountIn) < BigInt(b.amountIn)
          ? -1
          : BigInt(a.amountIn) > BigInt(b.amountIn)
            ? 1
            : 0,
      );
    if (!found.length)
      throw Object.assign(Error("no_pool"), { authoritative: true });
    return {
      from,
      out,
      amountOut: String(amountOut),
      ...found[0],
      tiers: found,
    };
  });
}
export function matchingQuote(snapshot, from, out, n) {
  return snapshot.quotes.find(
    (q) => q.from === from && q.out === out && q.amountOut === String(n),
  );
}

const tokenBalance = new Interface([
  "function balanceOf(address) view returns (uint256)",
]);

export function normalizeWalletAddress(input) {
  const value = String(input).trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw Error("address");
  const normalized = getAddress(value);
  if (normalized === ZeroAddress) throw Error("address");
  return normalized;
}

export async function readWalletBalances(input, observe = atHead) {
  const address = normalizeWalletAddress(input);
  return observe(137, async (call) => {
    const query = tokenBalance.encodeFunctionData("balanceOf", [address]);
    const rows = await Promise.all(
      Object.entries(assets).map(async ([key, asset]) => {
        const raw = await call(asset.address, query);
        const [amount] = tokenBalance.decodeFunctionResult("balanceOf", raw);
        return [key, String(amount)];
      }),
    );
    return { address, balances: Object.fromEntries(rows) };
  });
}
