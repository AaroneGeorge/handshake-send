import { isBytes32 } from "@/lib/handshake";
import { holdView } from "../../_relayer/ops";
import { fail, failFrom, json, rateLimited, readHold } from "../../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/hold/:id: chain state + cached tx hashes + seconds to expiry. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (rateLimited(req, 120, "get")) return fail("Too many requests. Wait a minute.", 429, "RateLimited");
  const { id } = await params;
  if (!isBytes32(id)) return fail("Not a payment id.", 400);
  try {
    const h = await readHold(id);
    if (h.state === 0) return fail("No payment with this id exists on this network.", 404, "NotFound");
    return json(holdView(id, h));
  } catch (e) {
    return failFrom(e);
  }
}
