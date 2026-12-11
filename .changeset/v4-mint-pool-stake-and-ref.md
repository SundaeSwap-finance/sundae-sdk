---
"@sundaeswap/core": minor
---

`mintPool` (v4) takes `poolStakeAddress`, a bech32 stake address whose credential
the pool address carries, so the pool's ADA delegates through it. Without it the
pool address has no stake credential, as before. A pool's address never changes,
so the choice is permanent.

`mintPool` (v4) sends the CIP-68 reference token to `referenceTokenAddress`, or to
`ownerAddress` when it is omitted. It no longer sends it to the pool address: a
pool spend requires a datum, so a reference token there could never move, and
Destroy, which burns it, could never run. A pool address is refused.
A stake address is refused too: it cannot hold an output. The reference output
carries an inline Void datum, so a Plutus V1/V2 script address can spend it.

`SundaeUtils.getStakeCredential` returns the stake credential of a bech32 stake
address.
