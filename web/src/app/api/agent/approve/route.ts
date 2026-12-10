import { handshakeSendAbi } from "@aevum-kit/aevum";
import { isHex, type Hex } from "viem";
import { publicClient } from "@/lib/server/chain";
import { VENDOR } from "@/lib/agent";
import { invalidateLogs } from "../_lib/logs";
import { ApiError, claimCode, claimPath, codeCommit, fail, hsAddress, ok, readBody, requireRole, sendAs } from "../_lib/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/agent/approve {holdId} : Alice approves an agent request with a fresh pairing code (ownerApprove with its
 * commitment). The claim link goes to the vendor's SAVED contact, so only the real vendor can release it.
 */
export async function POST(req: Request) {
  try {
    const { holdId } = await readBody(req);
    if (typeof holdId !== "string" || !isHex(holdId) || holdId.length !== 66) throw new ApiError(400, "holdId must be a 32-byte hex id.", "BadParams");
    const owner = requireRole("alice");
    const h = (await publicClient.readContract({
      address: hsAddress(),
      abi: handshakeSendAbi,
      functionName: "getHold",
      args: [holdId as Hex],
    })) as unknown as { payer: string; kind: number; state: number };
    if (Number(h.state) === 0) throw new ApiError(404, "No such request.", "NotFound");
    if (h.payer.toLowerCase() !== owner.toLowerCase() || Number(h.kind) !== 1) throw new ApiError(422, "This is not one of the agent's requests.", "NotPayer");
    const code = await claimCode(holdId as Hex);
    const { txHash, receipt } = await sendAs("alice", "ownerApprove", [holdId as Hex, codeCommit(holdId as Hex, code)]);
    invalidateLogs();
    return ok({
      holdId,
      txHash,
      pending: !receipt,
      claimLink: claimPath(holdId as Hex, code),
      sentTo: `${VENDOR}'s saved contact`,
      plain: `Approved. Claim link sent to ${VENDOR}'s saved contact.`,
    });
  } catch (e) {
    return fail(e);
  }
}
