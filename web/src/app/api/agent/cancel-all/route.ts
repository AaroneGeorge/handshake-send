import { invalidateLogs, loadLogs } from "../_lib/logs";
import { fail, limit, ok, requireRole, sendAs, toApiError } from "../_lib/server";
import { pendingRequests } from "../_lib/state";

export const dynamic = "force-dynamic";

/** POST /api/agent/cancel-all : Alice cancels every agent request still pending, one transaction each. */
export async function POST(req: Request) {
  try {
    limit(req);
    const owner = requireRole("alice");
    const pending = await pendingRequests(owner, await loadLogs(true));
    const results: { holdId: string; txHash?: string; error?: string }[] = [];
    for (const p of pending) {
      try {
        const { txHash } = await sendAs("alice", "cancel", [p.holdId]);
        results.push({ holdId: p.holdId, txHash });
      } catch (e) {
        results.push({ holdId: p.holdId, error: toApiError(e).plain });
      }
    }
    invalidateLogs();
    const done = results.filter((r) => r.txHash).length;
    return ok({
      results,
      plain: pending.length === 0 ? "Nothing pending." : `Cancelled ${done} of ${pending.length} pending request${pending.length === 1 ? "" : "s"}.`,
    });
  } catch (e) {
    return fail(e);
  }
}
