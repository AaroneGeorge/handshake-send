# Handshake Send: demo run (`pnpm e2e`)

The demo flow, run headless on chain with the testnet role keys. Reproduce with `pnpm e2e` (see the README).

- Network: Aevum testnet (chain 44005)
- HandshakeSend: [`0xb8F76538030e715Dc61a35eECAe6a81740fB9528`](https://explorer-test.qday.info/address/0xb8F76538030e715Dc61a35eECAe6a81740fB9528)
- tUSD8: `0x456569838f1d43009A91ebA4263147Afd7233483`
- Date: 2026-12-11 00:00:09 UTC
- Result: 19/19 steps as expected
- Alice's tUSD8: 5 before, 5 after (every token came back; only gas was spent)
- Gas spent (tQDAY): alice 0.000503, relayer 0.001058, mallory 0.000034, agent 0.000440

| step | expected | result | tx |
|---|---|---|---|
| 0. reset: Alice clears old trust with Bob | TrustRevoked | TrustRevoked, TrustRevoked | [0xac7c5c7b…](https://explorer-test.qday.info/tx/0xac7c5c7bf54e1f0bd65db1c81a7d8c20c9af301da99450cd0f52ec166c770f18) |
| 1. Alice sends Bob 0.10 (new address) | HoldCreated | HoldCreated | [0x2482d27c…](https://explorer-test.qday.info/tx/0x2482d27c84d364d1d60bd1bfcd0010b3ee450edcf8678854cd5636b11ecbdda0) |
| 2. Bob accepts with the pairing code | TrustSet + Released | TrustSet, Released | [0xf5c9ba98…](https://explorer-test.qday.info/tx/0xf5c9ba98ee7e7c257229723478d6a72158b22c0c0536bf0489550d44847f4176) |
| 3. Alice sends 0.10 to the lookalike | HoldCreated | HoldCreated | [0x3eaa30a7…](https://explorer-test.qday.info/tx/0x3eaa30a7c3f89df6b67fc4977865df78239e6a6147498fd9f3b8d2f141f5e4e9) |
| 4. Mallory accepts without the code | revert BadCode | BadCode (reverted) | [0x22b86409…](https://explorer-test.qday.info/tx/0x22b86409fb847b1decb38826ddb43810c747e726121af974274ae9f1dfcfec90) |
| 5. Alice cancels the lookalike hold | Cancelled | Cancelled | [0x143bcb2f…](https://explorer-test.qday.info/tx/0x143bcb2f50a5fd3e029578c997b7d20390fe3cccdba6ce4629167251b330136c) |
| 6. Alice sends Bob 0.20 (trusted, under cap) | PaidDirect | PaidDirect | [0x114e053b…](https://explorer-test.qday.info/tx/0x114e053be05c1ae370d48a85064b4a33efdbd911df3a7637e546edad9f833ec9) |
| 7. Alice sends Bob 0.40 (over the 0.25 cap) | HoldCreated | HoldCreated | [0xa390b870…](https://explorer-test.qday.info/tx/0xa390b8709077b044225dea91104c07fd0c031ff0fe1624ddf0bfc55dbf7397cb) |
| 8. Alice cancels the over-cap hold | Cancelled | Cancelled | [0xc3cd80d4…](https://explorer-test.qday.info/tx/0xc3cd80d4eb516b08d8a1208ae058faa3006b47c026f0ef87c8d278f975845c9e) |
| 9. Alice sets the mandate 0.30 / day 0.50 / budget 1.00 / 1 h | MandateSet | MandateSet | [0x10ad3f79…](https://explorer-test.qday.info/tx/0x10ad3f7998259c0895bfabb617292c62ca4e15af1dfb48733082da6ed43895a3) |
| 10. Alice promotes Bob to agent payee (cap 0.30) | PayeeSet | PayeeSet | [0x4d1d8042…](https://explorer-test.qday.info/tx/0x4d1d804294360df7697f16d0260f471c7afefd34628a8180e93f6be6c218d90c) |
| 11. Agent pays invoice #1 (Bob, 0.10) | AgentPaid | AgentPaid | [0x63b39b39…](https://explorer-test.qday.info/tx/0x63b39b39f1d8c51dd7e71eadcb8de428e09cd9bf495a583cb7098a953772e3ce) |
| 12. Agent pays invoice #2 (poisoned: lookalike address) | HoldCreated + AgentHeld(NEW_PAYEE) | HoldCreated, AgentHeld(NEW_PAYEE) | [0xca784ead…](https://explorer-test.qday.info/tx/0xca784eadf872d2378dbb11d93897f103172171a11b4b1b0757baba7daa88a8df) |
| 13. Alice cancels the agent's held request | Cancelled | Cancelled | [0xd4243744…](https://explorer-test.qday.info/tx/0xd4243744bd512dcf6053e018f84ab36faf6780c53c6ae79a513c06dd819d31c8) |
| 14. Agent pays invoice #3 (0.90) | Refused(OVER_PER_PAYMENT_CAP) | Refused(OVER_PER_PAYMENT_CAP) | [0x780fb40a…](https://explorer-test.qday.info/tx/0x780fb40a4e89d5934d0c13c853fb8dbfcb4a6db0bb0c26d08fb09c3356f00175) |
| 15. Alice revokes the mandate | MandateRevoked | MandateRevoked | [0x4d0aadfa…](https://explorer-test.qday.info/tx/0x4d0aadfacdca73b0252d4dee6222e53d58990b30b2736fd589e2d206b6a0946b) |
| 16. Agent retries invoice #1 after revoke | Refused(REVOKED) | Refused(REVOKED) | [0xe8d57fa1…](https://explorer-test.qday.info/tx/0xe8d57fa187866e54dbe535a9f2d8cc66c324ecbba1a5bf630793ca82ab9dcbd7) |
| 17. Bob returns 0.4 to Alice (gasless 3009) | transfer | success | [0xaf6bc24b…](https://explorer-test.qday.info/tx/0xaf6bc24bdeadb8b88bc54db72bf2bde4f32fd1f3b17e5d65a5c97c97552d072f) |
| 18. Alice's tUSD8 is back to its start | 5 | 5 |  |

Reason codes: `Refused` and `AgentHeld` carry a reason (OVER_PER_PAYMENT_CAP, REVOKED, NEW_PAYEE, ...). A
`Refused` transaction succeeds on purpose: the refusal itself is the on-chain audit record.

## Known issues

- Aevum's public RPC gateway sometimes refuses connections for a few seconds; the relayer retries for about 10 s,
  then answers with a plain "please try again" message. Nothing is sent in that case.
