import type { Hex } from "viem";
import type { HoldParams } from "@/lib/handshake";
import { relayDeposit } from "../_relayer/ops";
import { address, bytes32, obj, uint } from "../_relayer/parse";
import { failFrom, json, readBody } from "../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/hold {params:{sender,receiver,amount,timeout,trustCap,salt}, codeCommit, auth:{validAfter,validBefore,v,r,s}}
 * Relays HandshakeSend.deposit with the sender's own EIP-3009 signature (nonce = computeNonce(holdId, codeCommit)).
 * Idempotent by holdId. Returns {holdId, mode: "held"|"direct", txHash, status}.
 */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const p = obj(body.params, "params");
    const a = obj(body.auth, "auth");
    const params: HoldParams = {
      sender: address(p.sender, "params.sender"),
      receiver: address(p.receiver, "params.receiver"),
      amount: uint(p.amount, "params.amount"),
      timeout: Number(uint(p.timeout, "params.timeout", 2n ** 40n - 1n)),
      trustCap: uint(p.trustCap, "params.trustCap"),
      salt: bytes32(p.salt, "params.salt"),
    };
    const v = Number(uint(a.v, "auth.v", 255n));
    const auth = {
      validAfter: uint(a.validAfter, "auth.validAfter", 2n ** 64n),
      validBefore: uint(a.validBefore, "auth.validBefore", 2n ** 64n),
      v,
      r: bytes32(a.r, "auth.r") as Hex,
      s: bytes32(a.s, "auth.s") as Hex,
    };
    return json(await relayDeposit(params, bytes32(body.codeCommit, "codeCommit"), auth));
  } catch (e) {
    return failFrom(e);
  }
}
