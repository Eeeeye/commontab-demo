import {
  AbiCoder,
  TypedDataEncoder,
  keccak256,
  toUtf8Bytes,
  getAddress,
} from "./ethers.js";

export const invoiceTypes = {
  Invoice: [
    { name: "orderId", type: "bytes32" },
    { name: "agentNode", type: "bytes32" },
    { name: "payee", type: "address" },
    { name: "total", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "rosterHash", type: "bytes32" },
    { name: "memoHash", type: "bytes32" },
  ],
};
export const pledgeTypes = {
  Pledge: [
    { name: "invoice", type: "bytes32" },
    { name: "payer", type: "address" },
    { name: "share", type: "uint256" },
    { name: "token", type: "address" },
    { name: "maxInput", type: "uint256" },
    { name: "revision", type: "uint256" },
  ],
};
export const issueTypes = {
  IssueOrder: [
    { name: "requestId", type: "bytes32" },
    { name: "memoHash", type: "bytes32" },
    { name: "total", type: "uint256" },
    { name: "rosterHash", type: "bytes32" },
    { name: "validUntil", type: "uint256" },
  ],
};
export function equalShare(total, count, index) {
  const part = BigInt(total) / BigInt(count);
  return String(
    index === count - 1 ? BigInt(total) - part * BigInt(index) : part,
  );
}
export const tokenABI = [
  "function approve(address spender,uint256 amount) returns (bool)",
  "function allowance(address owner,address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
];
export const baseABI = [
  "function revoke(bytes32 invoice)",
  "function revision(bytes32 invoice,address payer) view returns(uint256)",
];
export const domainFor = (chainId, verifyingContract) => ({
  name: "CommonTab",
  version: "1",
  chainId,
  verifyingContract,
});
export const rosterFor = (members) =>
  keccak256(
    AbiCoder.defaultAbiCoder().encode(
      ["address[]", "uint256[]"],
      [members.map((m) => getAddress(m.address)), members.map((m) => m.share)],
    ),
  );
export const memoFor = (memo) => keccak256(toUtf8Bytes(memo));
export const issueTerms = (id, memo, total, members, validUntil) => ({
  requestId: memoFor(id),
  memoHash: memoFor(memo),
  total: String(total),
  rosterHash: rosterFor(members),
  validUntil,
});
export const invoiceId = (domain, invoice) =>
  TypedDataEncoder.hash(domain, invoiceTypes, invoice);
export const pledgeFor = (id, member, token, cap, revision) => ({
  invoice: id,
  payer: member.address,
  share: String(member.share),
  token,
  maxInput: String(cap),
  revision: String(revision),
});
