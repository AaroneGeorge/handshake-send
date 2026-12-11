import { agentState } from "../_lib/state";
import { fail, limitRead, ok } from "../_lib/server";

export const dynamic = "force-dynamic";

/** GET /api/agent/state : Alice's mandate, spend, payees with ladder levels, and pending agent requests. */
export async function GET(req: Request) {
  try {
    limitRead(req);
    return ok(await agentState());
  } catch (e) {
    return fail(e);
  }
}
