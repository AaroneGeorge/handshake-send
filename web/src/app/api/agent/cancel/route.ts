import { isHex, type Hex } from "viem";
import { invalidateLogs } from "../_lib/logs";
import { ApiError, fail, ok, readBody, sendAs } from "../_lib/server";

export const dynamic = "force-dynamic";

/** POST /api/agent/cancel {holdId} : Alice cancels one agent request (her own transaction). Nothing is paid. */
export async function POST(req: Request) {
  try {
    const { holdId } = await readBody(req);
    if (typeof holdId !== "string" || !isHex(holdId) || holdId.length !== 66) throw new ApiError(400, "holdId must be a 32-byte hex id.", "BadParams");
    const { txHash, receipt } = await sendAs("alice", "cancel", [holdId as Hex]);
    invalidateLogs();
    return ok({ holdId, txHash, pending: !receipt, plain: "Cancelled: nothing was paid" });
  } catch (e) {
    return fail(e);
  }
}
