import { startSignerTrial } from "./ens-trial.mjs?release=9070299afbe3";

export function bindSignerPanel(rpc, loadArtifact) {
  const el = (id) => document.getElementById(id);
  const rotate = el("rotateSigner"),
    pay = el("payNewSigner"),
    reset = el("resetEns");
  const status = el("ensStatus");
  let trial;

  function showReceipt(receipt, amount, debits) {
    el(amount).textContent = receipt.paidUSDC + " USDC to the studio";
    el(debits).textContent =
      receipt.debits.length +
      " of 3 wallets debited · " +
      receipt.swaps +
      (receipt.swaps === 1 ? " pool swap" : " pool swaps");
  }
  function showEvidence(r) {
    for (const [element, value] of [
      ["ensName", r.name],
      ["ensOriginal", r.originalSigner],
      ["ensCurrent", r.currentSigner],
      ["ensInvoice", r.digest],
      ["ensPledges", r.authorizations],
      ["ensPayee", r.payee],
    ])
      el(element).textContent = value;
    const block = el("ensBlock");
    block.textContent = r.baseBlock.toLocaleString("en-US") + " ↗";
    block.href = "https://sepolia.etherscan.io/block/" + r.baseBlock;
    el("ensEvidence").hidden = false;
  }
  const short = (address) => address.slice(0, 6) + "…" + address.slice(-4);
  async function run(action) {
    if (action.disabled) return;
    action.disabled = reset.disabled = true;
    try {
      if (action === rotate) {
        status.textContent =
          "Signing the three shares, rotating the ENS record and presenting the old invoice…";
        trial = await startSignerTrial(rpc, await loadArtifact());
        const r = trial.rejected;
        showEvidence(r);
        showReceipt(r, "ensOldAmount", "ensOldDebits");
        el("ensReceipts").hidden = false;
        status.textContent =
          "ENS signer changed from " +
          short(r.originalSigner) +
          " to " +
          short(r.currentSigner) +
          ". Old invoice rejected (" +
          r.reason +
          "). The order is still open.";
        rotate.hidden = true;
        pay.hidden = reset.hidden = false;
        pay.focus({ preventScroll: true });
      } else {
        status.textContent =
          "The new signer is signing the same invoice. Checking settlement with the three original approvals…";
        const paid = await trial.pay();
        showReceipt(paid, "ensNewAmount", "ensNewDebits");
        el("ensNewHeading").textContent = "New signature accepted";
        el("ensNewReceipt").dataset.paid = "";
        status.textContent =
          "Payment verified. The new signer approved the same invoice and payout address. All three original payer signatures were reused.";
        pay.hidden = true;
      }
    } catch (error) {
      const reason = error.shortMessage || error.message || String(error);
      status.textContent =
        "Could not verify this step. " +
        reason +
        (trial
          ? " Retry or start a fresh ENS trial."
          : " Try the old signature again.");
    } finally {
      action.disabled = reset.disabled = false;
    }
  }
  rotate.disabled = false;
  rotate.onclick = () => run(rotate);
  pay.onclick = () => run(pay);
  reset.onclick = () => {
    trial = null;
    el("ensReceipts").hidden =
      el("ensEvidence").hidden =
      pay.hidden =
      reset.hidden =
        true;
    el("ensEvidence").open = false;
    delete el("ensNewReceipt").dataset.paid;
    el("ensNewHeading").textContent = "New signature";
    el("ensNewAmount").textContent = "Awaiting the studio";
    el("ensNewDebits").textContent =
      "The three payer approvals are still available.";
    status.textContent = "";
    rotate.hidden = false;
    rotate.focus({ preventScroll: true });
  };
}
