import { chain } from "@/lib/server/chain";
import { cancelTypedData, deadlineIn, sameAddr } from "@/lib/handshake";
import { demoAccount } from "../../_relayer/demo";
import { relayCancel } from "../../_relayer/ops";
import { bytes32 } from "../../_relayer/parse";
import { contract, failFrom, json, readDemoBody, readHold, Refusal } from "../../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/demo/cancel {holdId}: Alice signs an EIP-712 Cancel; the relayer submits cancelWithSig. */
export async function POST(req: Request) {
  try {
    const body = await readDemoBody(req);
    const holdId = bytes32(body.holdId, "holdId");
    const alice = demoAccount("alice");
    const h = await readHold(holdId);
    if (h.state !== 0 && !sameAddr(h.payer, alice.address)) throw new Refusal("Only the sender can cancel this payment.", 422, "NotPayer");
    const deadline = deadlineIn(600);
    const signature = await alice.signTypedData(cancelTypedData(chain.id, contract(), { holdId, deadline }));
    const r = await relayCancel(holdId, deadline, signature);
    return json({ txHash: r.txHash, status: r.status });
  } catch (e) {
    return failFrom(e);
  }
}
