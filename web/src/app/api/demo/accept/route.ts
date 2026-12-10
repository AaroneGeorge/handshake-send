import { chain, tokenAddress } from "@/lib/server/chain";
import { acceptTypedData, deadlineIn, random32 } from "@/lib/handshake";
import { demoAccount } from "../../_relayer/demo";
import { relayAccept } from "../../_relayer/ops";
import { bytes32 } from "../../_relayer/parse";
import { contract, failFrom, json, readBody, readHold, Refusal } from "../../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/demo/accept {as: "bob"|"mallory", holdId, code?, force?}
 * The role signs an EIP-712 Accept on the server; the relayer submits it after simulation. Without a code (Mallory
 * never gets one) a random code is used, and simulation refuses with BadCode. force=true submits anyway with a fixed
 * gas limit so the failed tx is visible on the explorer.
 */
export async function POST(req: Request) {
  try {
    const body = await readBody(req);
    const as = body.as === "bob" || body.as === "mallory" ? body.as : null;
    if (!as) throw new Refusal('"as" must be "bob" or "mallory".', 400);
    const holdId = bytes32(body.holdId, "holdId");
    const code = body.code === undefined || body.code === null || body.code === "" ? random32() : bytes32(body.code, "code");
    const force = body.force === true;
    const acct = demoAccount(as);
    const h = await readHold(holdId);
    const deadline = deadlineIn(600);
    const signature = await acct.signTypedData(
      acceptTypedData(chain.id, contract(), { holdId, payer: h.payer, receiver: h.receiver, token: tokenAddress, amount: h.amount, code, deadline }),
    );
    const r = await relayAccept(holdId, code, deadline, signature, { force, key: `${force ? "force" : "accept"}:${holdId}:${as}` });
    return json({ txHash: r.txHash, status: r.status, as, signer: acct.address });
  } catch (e) {
    return failFrom(e);
  }
}
