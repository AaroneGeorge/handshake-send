import { relayAccept } from "../_relayer/ops";
import { bytes32, sig, uint } from "../_relayer/parse";
import { failFrom, json, readBody } from "../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/accept {holdId, code, deadline, signature}: the receiver's own EIP-712 Accept, relayed. Returns {txHash, status}. */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const r = await relayAccept(bytes32(body.holdId, "holdId"), bytes32(body.code, "code"), uint(body.deadline, "deadline", 2n ** 64n - 1n), sig(body.signature));
    return json({ txHash: r.txHash, status: r.status });
  } catch (e) {
    return failFrom(e);
  }
}
