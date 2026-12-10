import { relayRefund } from "../_relayer/ops";
import { bytes32 } from "../_relayer/parse";
import { failFrom, json, readBody } from "../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/refund {holdId}: permissionless refund to the payer after the timeout. Returns {txHash, status}. */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const r = await relayRefund(bytes32(body.holdId, "holdId"));
    return json({ txHash: r.txHash, status: r.status });
  } catch (e) {
    return failFrom(e);
  }
}
