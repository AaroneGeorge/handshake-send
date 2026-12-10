# Handshake Send: demo run (`pnpm e2e`)

The demo flow, run headless on chain with the testnet role keys. Reproduce with `pnpm e2e` (see the README).

- Network: local fork of Aevum (chain 440050)
- HandshakeSend: `0xAC432bB7Ed71Fea291bf236744cB8ED87A9C582E`
- tUSD8: `0x456569838f1d43009A91ebA4263147Afd7233483`
- Date: 2026-12-10 23:52:16 UTC
- Result: 18/18 steps as expected
- Alice's tUSD8: 9.9 before, 9.9 after (every token came back; only gas was spent)
- Gas spent (tQDAY): relayer 0.001058, mallory 0.000034, alice 0.000454, agent 0.000440

| step | expected | result | tx |
|---|---|---|---|
| 1. Alice sends Bob 0.10 (new address) | HoldCreated | HoldCreated | `0x7d479bde…` |
| 2. Bob accepts with the pairing code | TrustSet + Released | TrustSet, Released | `0x189ee4d9…` |
| 3. Alice sends 0.10 to the lookalike | HoldCreated | HoldCreated | `0x56d53798…` |
| 4. Mallory accepts without the code | revert BadCode | BadCode (reverted) | `0x86e87719…` |
| 5. Alice cancels the lookalike hold | Cancelled | Cancelled | `0x612ea009…` |
| 6. Alice sends Bob 0.20 (trusted, under cap) | PaidDirect | PaidDirect | `0xf2a39bac…` |
| 7. Alice sends Bob 0.40 (over the 0.25 cap) | HoldCreated | HoldCreated | `0x2e4c3ae4…` |
| 8. Alice cancels the over-cap hold | Cancelled | Cancelled | `0xf6ce2d96…` |
| 9. Alice sets the mandate 0.30 / day 0.50 / budget 1.00 / 1 h | MandateSet | MandateSet | `0xa5c40e5e…` |
| 10. Alice promotes Bob to agent payee (cap 0.30) | PayeeSet | PayeeSet | `0x9a4aed99…` |
| 11. Agent pays invoice #1 (Bob, 0.10) | AgentPaid | AgentPaid | `0xb0476eed…` |
| 12. Agent pays invoice #2 (poisoned: lookalike address) | HoldCreated + AgentHeld(NEW_PAYEE) | HoldCreated, AgentHeld(NEW_PAYEE) | `0xa63ea159…` |
| 13. Alice cancels the agent's held request | Cancelled | Cancelled | `0xfbbbb4d1…` |
| 14. Agent pays invoice #3 (0.90) | Refused(OVER_PER_PAYMENT_CAP) | Refused(OVER_PER_PAYMENT_CAP) | `0xb5693e4b…` |
| 15. Alice revokes the mandate | MandateRevoked | MandateRevoked | `0x1652deef…` |
| 16. Agent retries invoice #1 after revoke | Refused(REVOKED) | Refused(REVOKED) | `0x4694a593…` |
| 17. Bob returns 0.4 to Alice (gasless 3009) | transfer | success | `0xd761b112…` |
| 18. Alice's tUSD8 is back to its start | 9.9 | 9.9 |  |

Reason codes: `Refused` and `AgentHeld` carry a reason (OVER_PER_PAYMENT_CAP, REVOKED, NEW_PAYEE, ...). A
`Refused` transaction succeeds on purpose: the refusal itself is the on-chain audit record.
