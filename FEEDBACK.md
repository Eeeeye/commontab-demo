# TokenFit · Uniswap developer feedback

TokenFit checks whether a Polygon destination takes native USDC or bridged USDC.e. When the practice wallet has the wrong version, the user needs an exact amount of the accepted token. We tested the Uniswap v3 QuoterV2 and SwapRouter02 contracts on Polygon PoS. The demo uses the protocol contracts through public JSON-RPC.

## What worked

Exact-output quoting fits the wallet's question. The app subtracts the accepted token already in the wallet, queries the four direct-pool fee tiers at the same block, and chooses the lowest successful input quote. A user with 40 native USDC who wants 100 requests a quote for the missing 60. [Quote code](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/network.mjs#L174-L211)

We could verify execution without asking a judge to sign. At Polygon block 98,476,844, a read-only simulation seeded the practice wallet with 126 USDC.e. The router consumed 100.010877 USDC.e and credited 100 native USDC. We checked the pool's Swap event and both wallet balance changes. [Router call and checks](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/rehearsal.mjs#L49-L132) · [Captured inputs and result](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/chain-evidence.json#L142-L161)

## What took extra work

A symbol does not identify the underlying Polygon token. The published deployment table identifies the Uniswap contracts. We also needed Circle's contract list and the destination's rule to decide which token address to put in the quote. A small exact-output example using both Polygon USDC contracts would make this distinction obvious to first-time builders. [Polygon deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-polygon-deployments) · [Circle token addresses](https://www.circle.com/blog/native-usdc-now-available-on-polygon-pos)

Quoter reads and router rehearsals use different RPC capabilities. A public endpoint can return a price yet reject a multi-call simulation. Our UI reports a verified router result, a saved receipt or an unverified balance estimate according to what the node returned. A documented example that pins the block, sets an input cap, and checks the resulting token deltas would have shortened implementation. [Rehearsal implementation](https://github.com/Eeeeye/commontab-demo/blob/61bfd61638684c81bde31fd1b341f293aafdc931/assetcheck/rehearsal.mjs#L49-L138)
