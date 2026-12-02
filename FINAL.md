# The sealed key

The Furtive ceremony closed with **9 contributions**, listed in [TRANSCRIPT.md](TRANSCRIPT.md).
The last accepted key was finished with drand round [6693446](https://api.drand.sh/public/6693446), announced before the ceremony opened, so nobody could choose the final randomness:

`3446ac65319979950db073bba1699fed783ea56afa487763ca56f6b4e0c2a8c8`

Final key: [`transact_final.zkey`](https://github.com/furtiveapp/furtive-ceremony/releases/tag/final), SHA-256:
`5ac3145e815c84f5b581a39d93b993ca2f3f62517306c955dac32ab417c8d5e0`

Verification key: [`final/transact_vkey.json`](final/transact_vkey.json). Verifier contract: [`final/TransactVerifier.sol`](final/TransactVerifier.sol).

## Check it yourself

```
npx snarkjs zkey verify circuit/transact.r1cs ppot_0080_16.ptau transact_final.zkey
```

It lists all 9 contributions with the same hashes as the transcript, then the beacon from drand round 6693446.
