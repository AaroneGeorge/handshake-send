import { isAddress } from "viem";
import { buildFeed, loadLogs } from "../agent/_lib/logs";
import { ApiError, fail, ok } from "../agent/_lib/server";

export const dynamic = "force-dynamic";

/** GET /api/feed?owner=&addr= : the audit feed, one plain-language row per HandshakeSend event, newest first. */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const owner = q.get("owner")?.trim() || null;
    const addr = q.get("addr")?.trim() || null;
    for (const a of [owner, addr]) if (a && !isAddress(a)) throw new ApiError(400, `Not an address: ${a}`, "BadAddress");
    const rows = buildFeed(await loadLogs(), { owner, addr });
    return ok(rows);
  } catch (e) {
    return fail(e);
  }
}
