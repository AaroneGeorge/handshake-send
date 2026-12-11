import { erc20Abi } from "@aevum-kit/aevum";
import { chain, publicClient, tokenAddress } from "@/lib/server/chain";
import { deadlineIn, DUST, random32, transferAuthTypedData } from "@/lib/handshake";
import { demoAccount } from "../../_relayer/demo";
import { relayTransfer } from "../../_relayer/ops";
import { uint } from "../../_relayer/parse";
import { failFrom, json, readDemoBody, Refusal } from "../../_relayer/rails";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/demo/return {amount}: Bob gives test tUSD8 back to Alice (EIP-3009 transferWithAuthorization, relayed). */
export async function POST(req: Request) {
  try {
    const body = await readDemoBody(req);
    const bob = demoAccount("bob");
    const alice = demoAccount("alice");
    const value = uint(body.amount, "amount");
    if (value < DUST) throw new Refusal("Return at least 0.01 tUSD8.", 400);
    const bal = await publicClient.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "balanceOf", args: [bob.address] });
    if (value > bal) throw new Refusal("Bob does not hold that much tUSD8.", 422, "Insufficient");
    const validAfter = 0n;
    const validBefore = deadlineIn(600);
    const nonce = random32();
    const signature = await bob.signTypedData(
      transferAuthTypedData(chain.id, tokenAddress, { from: bob.address, to: alice.address, value, validAfter, validBefore, nonce }),
    );
    const r = await relayTransfer(bob.address, alice.address, value, validAfter, validBefore, nonce, signature);
    return json({ txHash: r.txHash, status: r.status });
  } catch (e) {
    return failFrom(e);
  }
}
