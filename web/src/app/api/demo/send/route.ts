import { chain, tokenAddress } from "@/lib/server/chain";
import { computeNonce, deadlineIn, depositAuthTypedData, type HoldParams } from "@/lib/handshake";
import { allowedDemoReceiver, demoAccount } from "../../_relayer/demo";
import { holdIdOf, relayDeposit, splitSig } from "../../_relayer/ops";
import { address, bytes32, uint } from "../../_relayer/parse";
import { contract, failFrom, json, readDemoBody, Refusal } from "../../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEMO_DEFAULT_TIMEOUT_S = 15 * 60;
const DEMO_MAX_TIMEOUT_S = 60 * 60;

/**
 * POST /api/demo/send {receiver, amount, trustCap, timeout, codeCommit, salt}  (amounts in base units, 6 decimals)
 * Alice signs the EIP-3009 ReceiveWithAuthorization on the server; the relayer deposits. The pairing code itself
 * never reaches the server: only its commitment.
 */
export async function POST(req: Request) {
  try {
    const body = await readDemoBody(req);
    const alice = demoAccount("alice");
    const receiver = address(body.receiver, "receiver");
    if (!allowedDemoReceiver(receiver))
      throw new Refusal("The demo sends only to Bob, Mallory's lookalike and Alice's saved contacts.", 400, "BadReceiver");
    const p: HoldParams = {
      sender: alice.address,
      receiver,
      amount: uint(body.amount, "amount"),
      timeout: body.timeout === undefined ? DEMO_DEFAULT_TIMEOUT_S : Number(uint(body.timeout, "timeout", 2n ** 40n - 1n)),
      trustCap: uint(body.trustCap, "trustCap"),
      salt: bytes32(body.salt, "salt"),
    };
    if (p.timeout > DEMO_MAX_TIMEOUT_S)
      throw new Refusal("The demo holds a payment for at most 1 hour, so nothing stays stranded.", 400, "BadParams");
    const codeCommit = bytes32(body.codeCommit, "codeCommit");
    const holdId = holdIdOf(p);
    const validAfter = 0n;
    const validBefore = deadlineIn(600);
    const signature = await alice.signTypedData(
      depositAuthTypedData(chain.id, tokenAddress, {
        from: alice.address,
        to: contract(),
        value: p.amount,
        validAfter,
        validBefore,
        nonce: computeNonce(holdId, codeCommit),
      }),
    );
    const { v, r, s } = splitSig(signature);
    return json(await relayDeposit(p, codeCommit, { validAfter, validBefore, v, r, s }));
  } catch (e) {
    return failFrom(e);
  }
}
