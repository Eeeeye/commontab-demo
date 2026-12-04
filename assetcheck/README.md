# TokenFit

[Open the judge demo](https://eeeeye.github.io/commontab-demo/assetcheck/) · [中文试玩](https://eeeeye.github.io/commontab-demo/assetcheck/?lang=zh)

A Polygon wallet holds 126 USDC.e. Can its owner deposit 100 into Kraken or use the Compound III USDC market? The destination, operation and contract determine the answer. All wallet balances in this demo are fictional.

## Try the same wallet twice

1. Open the demo on the December 5, 2026 case. Kraken accepts native USDC for deposits on Polygon. Inspect the Uniswap quote and rehearse the conversion. The default replay contains an actual read-only EVM result with before-and-after balances.
2. Choose the Compound III market, keep the same balances, then run the check. Its baseToken() returns bridged USDC.e. No conversion is needed to match that asset. The check covers asset compatibility and the Comet supply pause flag. It does not promise that a deposit will succeed or assess investment suitability.
3. Ask the notice reader “Can I still withdraw bridged USDC.e from Kraken on Polygon?” and apply the identified operation. November 16 and December 14 are distinct deadlines. Change the policy date to December 14 and check again.
4. Enter a PolygonScan contract link or address to inspect another market. Unsupported calls, unknown assets, conflicting interfaces and missing evidence stop the plan. Paste an English notice or supply a public, browser-readable HTTPS URL to retrieve a passage. Try the explicitly fictional conflicting notice. It names a real Polygon market and claims to accept native USDC. The reader retrieves the claim, calls the market, and shows the disagreement. Changing the claim to bridged USDC.e produces a match. A new read checks the claim again before preparing the practice wallet. Articles without a verifiable contract remain research leads.

## Evidence and implementation

- [Circle identifies both Polygon token contracts](https://www.circle.com/blog/native-usdc-now-available-on-polygon-pos). The practice wallet uses exact six-decimal integer amounts.
- [Kraken's source notice](https://support.kraken.com/articles/usdce-support-ending-arbitrum-optimism-polygon) is represented by a reviewed, signed interpretation published by this project. Changing the case date replays this published policy. New venue announcements require a fresh review.
- [Compound's published Polygon deployment](https://github.com/compound-finance/comet/blob/main/deployments/polygon/usdc/roots.json) is independently read from the chain. Other market addresses are probed for baseToken() and ERC-4626 asset(). A detected base-token match describes the underlying asset only.
- [core.mjs](./core.mjs) applies the destination rules and determines the shortfall. [notice-worker.mjs](./notice-worker.mjs) runs quantized FLAN-T5-small in the browser, selecting an operation and a passage from English prose. The worker has no wallet access. Structured decisions do not require inference.
- [network.mjs](./network.mjs) resolves the Sepolia ENSv2 name commontab.eth, verifies the signed EIP-712 directory and reads Polygon markets and Uniswap v3 QuoterV2. The published agent-endpoint web record points to the project card. Its assetDirectory locates the token and policy data. The signature authenticates the project's publication, not an endorsement by the venue or issuer.
- [Uniswap v3 deployments on Polygon](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-polygon-deployments). Quotes compare successful direct-pool fee tiers on one block for the exact shortfall. The input cap allows 0.5% price movement. Network gas is separate.
- [rehearsal.mjs](./rehearsal.mjs) calls eth_simulateV1 with synthetic balances in an isolated hypothetical block. It checks ERC-20 approval, exactOutputSingle on SwapRouter02, the pool Swap event and both balance deltas. The app never requests a signature or submits a transaction. The default [captured evidence](./chain-evidence.json) includes the simulated result. Live queries and recorded replays are labeled independently.
- The first view uses a captured block for instant playback. “Check compatibility” re-reads public RPCs. Exact matching captures can be replayed during a network outage. Other inputs with unavailable evidence yield an explicit hold or a balance estimate. Live exchange accounts, actual deposits and gas balances are outside the demo.
