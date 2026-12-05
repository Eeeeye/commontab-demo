# TokenFit

[Open the judge demo](https://eeeeye.github.io/commontab-demo/assetcheck/) · [中文试玩](https://eeeeye.github.io/commontab-demo/assetcheck/?lang=zh) · [Watch the 2:27 walkthrough](https://eeeeye.github.io/commontab-demo/assetcheck/showcase.mp4)

A Polygon wallet holds 126 USDC.e. Can its owner deposit 100 into Kraken or use the Compound III USDC market? The destination, operation and contract determine the answer. The default wallet has editable practice balances. Edit wallet → Public address reads both ERC-20 balances at the same Polygon block. Only the public address goes to the public Polygon RPC.

## Try the same wallet twice

1. Open the demo on the December 5, 2026 case. Kraken accepts native USDC for deposits on Polygon. Inspect the Uniswap quote and rehearse the conversion. The default replay contains an actual read-only EVM result with before-and-after balances. Open the evidence panel to download a JSON report with the amount, decision, evidence modes and rehearsal block.
2. Compare both destination cards for the same balances, then click Compound III to inspect its reasoning. Its baseToken() returns bridged USDC.e. No conversion is needed to match that asset. The check covers asset compatibility and the Comet supply pause flag. It does not promise that a deposit will succeed or assess investment suitability.
3. Ask the notice reader “Can I still withdraw bridged USDC.e from Kraken on Polygon?” and apply the identified operation. November 16 and December 14 are distinct deadlines. Change the policy date to December 14 and check again.
4. Enter a PolygonScan contract link or address to inspect another market. Unsupported calls, unknown assets, conflicting interfaces and missing evidence stop the plan. Paste an English notice or supply a public, browser-readable HTTPS URL to retrieve a passage. Try the explicitly fictional conflicting notice. It names a real Polygon market and claims to accept native USDC. The reader retrieves the claim, calls the market, and shows the disagreement. The home shortcut reuses a real [saved FLAN-T5 reading](./assetcheck/example-readings.json) only for the exact built-in text and question. Both the conflicting and corrected examples verify the contract live. Use “Run the model and verify” to rerun inference in the browser. Edited or pasted inputs always run the model. A new read checks the claim again before preparing the practice wallet. Articles without a verifiable contract remain research leads.

## Evidence and implementation

- [Circle identifies both Polygon token contracts](https://www.circle.com/blog/native-usdc-now-available-on-polygon-pos). The practice wallet uses exact six-decimal integer amounts.
- [Kraken's source notice](https://support.kraken.com/articles/usdce-support-ending-arbitrum-optimism-polygon) is represented by a reviewed, signed interpretation published by this project. Changing the case date replays this published policy. New venue announcements require a fresh review.
- [Compound's published Polygon deployment](https://github.com/compound-finance/comet/blob/main/deployments/polygon/usdc/roots.json) is independently read from the chain. Other market addresses are probed for baseToken() and ERC-4626 asset(). A detected base-token match describes the underlying asset only.
- [core.mjs](./assetcheck/core.mjs) applies the destination rules and determines the shortfall. [notice-worker.mjs](./assetcheck/notice-worker.mjs) runs quantized FLAN-T5-small in the browser, selecting an operation and a passage from English prose. The worker has no wallet access. Structured decisions do not require inference.
- [inspection.mjs](./assetcheck/inspection.mjs) checks both venues in one run, sharing identity, market and exact-amount quote reads. Each venue retains its own result and evidence source.
- [network.mjs](./assetcheck/network.mjs) resolves the Sepolia ENSv2 name commontab.eth, verifies the signed EIP-712 directory and reads Polygon markets and Uniswap v3 QuoterV2. The published agent-endpoint web record points to the project card. Its assetDirectory locates the token and policy data. The signature authenticates the project's publication, not an endorsement by the venue or issuer.
- [Uniswap v3 deployments on Polygon](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-polygon-deployments). Quotes compare successful direct-pool fee tiers on one block for the exact shortfall. The input cap allows 0.5% price movement. Network gas is separate.
- [rehearsal.mjs](./assetcheck/rehearsal.mjs) calls eth_simulateV1 with synthetic balances in an isolated hypothetical block. It checks ERC-20 approval, exactOutputSingle on SwapRouter02, the pool Swap event and both balance deltas. The app never requests a signature or submits a transaction. The default [captured evidence](./assetcheck/chain-evidence.json) includes the simulated result. Live queries and recorded replays are labeled independently.
- The first view uses a captured block for instant playback. “Refresh live” re-reads public RPCs. Exact matching captures can be replayed during a network outage. Other inputs with unavailable evidence yield an explicit hold or a balance estimate. Live exchange accounts, actual deposits and gas balances are outside the demo.

## Verify the integrations

- [ENSv2 record resolution](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/network.mjs#L106-L132) and [directory signature verification](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/network.mjs#L49-L62)
- [Uniswap v3 exact-output quotes](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/network.mjs#L174-L211) and [SwapRouter02 rehearsal with balance checks](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/rehearsal.mjs#L49-L132)
- [Developer feedback](https://github.com/Eeeeye/commontab-demo/blob/main/FEEDBACK.md) and [compatibility tests](https://github.com/Eeeeye/commontab-demo/blob/main/test/assetcheck.test.mjs)

The 2:27 walkthrough was recorded from the public app with a warmed, byte-verified copy of the published browser model. Notice inference, market reads and swap simulation ran during recording.

The public repository contains the files served to judges. To run it locally, clone it, run `python3 -m http.server 8080` in its root, then open `http://localhost:8080/assetcheck/`. For the regression suite, run `pnpm install --ignore-scripts` followed by `pnpm test` in that root.

## Build history and AI assistance

During Agentic Markets the project evolved from CommonTab into TokenFit. TokenFit reused the ENS name and browser model assets from the earlier prototypes built during this event. The asset-compatibility planner, notice cross-check, Polygon market reads, exact-output quotes, and swap rehearsal are TokenFit work. The public repository retains the sequence of demo releases. [Release history](https://github.com/Eeeeye/commontab-demo/commits/main/)

The entrant selected the wallet problem, challenged proposals that a price script could solve, and requested a working demo showing where an agent could save users research. OpenAI Codex wrote the TokenFit interface, decision logic, notice worker, network integration, read-only rehearsal and automated tests under that direction, and helped with release verification and documentation. At runtime, FLAN-T5-small selects evidence from English notices in the browser. The app checks contract addresses and token amounts with deterministic code. The build uses ethers.js, Transformers.js and ONNX Runtime.
