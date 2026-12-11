"use client";

import { useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import { useAccount, useSignTypedData } from "wagmi";
import { codeFromHash, isBytes32 } from "@/lib/handshake";
import { useDemo } from "@/lib/client/store";
import { ClaimView, type Identity } from "./ClaimView";
import { StallBanner } from "./ui";

type Who = "bob" | "mallory" | "wallet";

/** /claim/<holdId>#c=<code>: the code is read from the fragment, which the browser never sends to a server. */
export function ClaimPage({ holdId }: { holdId: string }) {
  const { state } = useDemo();
  const [code, setCode] = useState<Hex | null>(null);
  const [ready, setReady] = useState(false);
  const [who, setWho] = useState<Who>("bob");
  const { address, isConnected } = useAccount();
  const { signTypedDataAsync } = useSignTypedData();

  useEffect(() => {
    const read = () => setCode(codeFromHash(window.location.hash));
    read();
    setReady(true);
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  if (!isBytes32(holdId))
    return (
      <div className="notice bad">
        <strong>This is not a payment link.</strong>
        <span>Ask the sender to resend it.</span>
      </div>
    );

  let identity: Identity | null = null;
  if (who === "wallet") {
    if (isConnected && address)
      identity = {
        kind: "wallet",
        name: "your wallet",
        address: address as Address,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        sign: (typed) => signTypedDataAsync(typed as any),
      };
  } else if (state?.roles[who]) identity = { kind: "demo", role: who, name: who === "bob" ? "Bob" : "Mallory", address: state.roles[who]! };

  return (
    <div className="hs-claim-page">
      <StallBanner />
      <div className="hs-claim-as">
        <span className="hs-small hs-muted">Open as</span>
        <div className="hs-seg" role="radiogroup" aria-label="Open as">
          {(["bob", "mallory", "wallet"] as Who[]).map((w) => (
            <button key={w} type="button" role="radio" aria-checked={who === w} onClick={() => setWho(w)}>
              {w === "bob" ? "Bob (demo)" : w === "mallory" ? "Mallory (demo)" : "My wallet"}
            </button>
          ))}
        </div>
      </div>
      {who === "wallet" && !isConnected && (
        <div className="notice warn">
          <span>Connect the wallet this payment was sent to (top right). You need a wallet on Aevum testnet (chain 44005).</span>
        </div>
      )}
      {ready ? <ClaimView holdId={holdId as Hex} code={code} identity={identity} /> : null}
    </div>
  );
}
