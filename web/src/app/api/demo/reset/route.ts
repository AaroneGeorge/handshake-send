import { startReset } from "../../_relayer/reset";
import { failFrom, json, readBody } from "../../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/demo/reset: cancels Alice's open payments, revokes Alice's trust in Bob and Mallory, and has Bob and
 * Mallory return their tUSD8 to Alice. Starts in the background (progress in the tx strip); at most once a minute.
 */
export async function POST(req: Request) {
  try {
    await readBody(req);
    return json(startReset(), 202);
  } catch (e) {
    return failFrom(e);
  }
}
