import { invalidateLogs } from "../_lib/logs";
import { fail, limit, ok, sendAs } from "../_lib/server";

export const dynamic = "force-dynamic";

/** POST /api/agent/revoke : Alice stops the agent at once (revokeMandate, her own transaction). */
export async function POST(req: Request) {
  try {
    limit(req);
    const { txHash, receipt } = await sendAs("alice", "revokeMandate", []);
    invalidateLogs();
    return ok({ txHash, pending: !receipt, plain: "Mandate revoked: the agent can pay nothing" });
  } catch (e) {
    return fail(e, { NoMandate: "There is no mandate to revoke." });
  }
}
