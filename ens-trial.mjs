import {
  AbiCoder,
  Interface,
  Wallet,
  ZeroHash,
  keccak256,
  verifyTypedData,
} from "./ethers.js";
import { domainFor, invoiceId, invoiceTypes } from "./protocol.mjs?release=5b62729f0bf8";
import { SEPOLIA } from "./sepolia-network.mjs?release=5b62729f0bf8";
import {
  preparePreview,
  simulateBlocks,
  verifyMerchantRecords,
  verifyNoDebits,
  verifyPaidSettlement,
} from "./sepolia-preview.mjs?release=5b62729f0bf8";

export async function startSignerTrial(rpc, artifact) {
  // Pick a cap from the practice pool so only the merchant key changes between attempts.
  const plan = await preparePreview(rpc, artifact, null);
  const replacement = Wallet.createRandom();
  const tab = new Interface(artifact.abi);
  const resolver = new Interface(["function setAddress(bytes,uint256,bytes)"]);
  const coder = AbiCoder.defaultAbiCoder();
  const domain = domainFor(SEPOLIA, plan.settlement);
  const [[, oldCall], ...balances] = plan.settlementChecks;
  const [fields, wire, oldSignature, payers, shares, pledges] = tab
    .decodeFunctionData("settle", oldCall.data)
    .toArray(true);
  const invoice = Object.fromEntries(
    invoiceTypes.Invoice.map(({ name }, i) => [name, fields[i]]),
  );
  if (
    invoiceId(domain, invoice) !== plan.digest ||
    verifyTypedData(domain, invoiceTypes, invoice, oldSignature) !==
      plan.signer ||
    replacement.address === plan.signer
  )
    throw Error(
      "Could not verify the original invoice and its issuing signer.",
    );
  const orderKey = keccak256(
    coder.encode(["bytes32", "bytes32"], [invoice.agentNode, invoice.orderId]),
  );
  const payerFingerprint = (data) =>
    keccak256(
      coder.encode(
        tab.getFunction("settle").inputs.slice(3),
        tab.decodeFunctionData("settle", data).toArray(true).slice(3),
      ),
    );
  const authorizations = payerFingerprint(oldCall.data);
  const orderState = [
    "order state",
    { ...oldCall, data: tab.encodeFunctionData("paid", [orderKey]) },
  ];
  const afterRotation = [
    [
      "rotate signer",
      {
        ...oldCall,
        from: plan.nameOwner,
        to: plan.recordResolver,
        data: resolver.encodeFunctionData("setAddress", [
          wire,
          60,
          replacement.address,
        ]),
      },
    ],
    [
      "read current signer",
      {
        ...oldCall,
        data: tab.encodeFunctionData("agentSigner", [wire, invoice.agentNode]),
      },
    ],
    ["settle", oldCall],
    ...balances,
    orderState,
  ];
  const history = [plan.prep, plan.execution, afterRotation];
  const evidence = {
    name: plan.name,
    baseBlock: plan.baseBlock,
    originalSigner: plan.signer,
    currentSigner: replacement.address,
    digest: plan.digest,
    authorizations,
    payee: plan.payee,
  };
  function checkRefusal(results) {
    const [, issued, rotated] = results;
    verifyMerchantRecords(tab, plan, issued);
    const [current] = tab.decodeFunctionResult(
      "agentSigner",
      rotated["read current signer"].returnData,
    );
    const [paid] = tab.decodeFunctionResult(
      "paid",
      rotated["order state"].returnData,
    );
    const tx = rotated.settle;
    const error = tx.error?.data || tx.returnData;
    if (
      current !== replacement.address ||
      tx.status !== "0x0" ||
      paid !== ZeroHash ||
      typeof error !== "string" ||
      tab.parseError(error)?.name !== "InvalidMerchant"
    )
      throw Error(
        "The old signature did not produce the expected ENS refusal on an unpaid invoice.",
      );
    verifyNoDebits(plan, rotated);
    return {
      ...evidence,
      state: "rejected",
      reason: "InvalidMerchant",
      debits: [],
      swaps: 0,
      paidUSDC: "0.00",
    };
  }
  const rejected = checkRefusal(await simulateBlocks(rpc, plan, history));
  return {
    rejected,
    async pay() {
      // Reuse the signed invoice, payers, shares and pledges byte for byte.
      const signature = await replacement.signTypedData(
        domain,
        invoiceTypes,
        invoice,
      );
      const data = tab.encodeFunctionData("settle", [
        fields,
        wire,
        signature,
        payers,
        shares,
        pledges,
      ]);
      if (
        verifyTypedData(domain, invoiceTypes, invoice, signature) !==
          replacement.address ||
        payerFingerprint(data) !== authorizations
      )
        throw Error(
          "The replacement signature or original payer authorizations could not be verified.",
        );
      const results = await simulateBlocks(rpc, plan, [
        ...history,
        [["settle", { ...oldCall, data }], ...balances, orderState],
      ]);
      // The second RPC replays the same pinned history before executing the new signature.
      checkRefusal(results);
      const settlement = results.at(-1);
      if (
        tab.decodeFunctionResult(
          "paid",
          settlement["order state"].returnData,
        )[0] !== plan.digest
      )
        throw Error("The original order was not recorded as paid.");
      return { ...evidence, ...verifyPaidSettlement(tab, plan, settlement) };
    },
  };
}
