import type { Metadata } from "next";
import Link from "next/link";
import { links, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { GitHubIcon } from "@/components/Icons";

export const metadata: Metadata = { title: "Docs" };

const REPO = "https://github.com/AaroneGeorge/handshake-send";
const CONTRACT = "0xb8F76538030e715Dc61a35eECAe6a81740fB9528"; // HandshakeSend on Aevum testnet (44005), verified

const sections = [
  { id: "how", label: "How it works" },
  { id: "ladder", label: "Trust ladder" },
  { id: "agent", label: "Agent mandate" },
  { id: "routes", label: "Pages" },
  { id: "contract", label: "Contract" },
  { id: "more", label: "More docs" },
];

const doc = (path: string) => `${REPO}/blob/main/${path}`;

export default function DocsPage() {
  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Docs</p>
          <h1>How Handshake Send works</h1>
          <p className="lede">
            The first payment to a new address waits until the receiver proves two things: they hold that address&apos;s key, and they
            have the pairing code from your link. A lookalike address has the key, never the code.
          </p>
        </div>
        <a className="btn secondary" href={REPO} target="_blank" rel="noreferrer">
          <GitHubIcon />
          View the code on GitHub
        </a>
      </div>

      <div className="docs">
        <nav className="docs-toc" aria-label="On this page">
          <p className="docs-toc-title">On this page</p>
          {sections.map((s) => (
            <a key={s.id} href={`#${s.id}`}>
              {s.label}
            </a>
          ))}
        </nav>

        <article className="docs-body">
          <section id="how">
            <h2>How it works</h2>
            <ol>
              <li>
                <strong>Hold.</strong> The sender signs one gasless tUSD8 authorization. The relayer deposits it into the contract, where it
                is <strong>HELD</strong> for the receiver, for 15 minutes or 1 hour in this demo. Nothing reaches the address yet.
              </li>
              <li>
                <strong>Pairing-code link.</strong> The sender&apos;s browser makes a random pairing code. Only its commitment goes on chain.
                The code travels in the claim link (<code>/claim/&lt;id&gt;#c=…</code>, after the <code>#</code>, so no server sees it).
                Send the link to the receiver&apos;s saved contact, not as a reply to the invoice or chat it came from.
              </li>
              <li>
                <strong>Receiver signs.</strong> The receiver opens the link and signs an Accept with the address the payment is held for.
                The signature binds the code. No gas and no tokens are needed. The payment is <strong>RELEASED</strong>.
              </li>
              <li>
                <strong>Wrong address.</strong> If the address was a lookalike, the real receiver&apos;s page says the payment is not
                addressed to them, and the lookalike&apos;s owner can sign but has no code: the contract refuses with{" "}
                <code>BadCode</code>. The sender cancels and gets the money back. Unclaimed payments go back to the sender after the
                timeout.
              </li>
            </ol>
          </section>

          <section id="ladder">
            <h2>Trust ladder</h2>
            <div className="table-wrap">
              <table className="data docs-table wide">
                <tbody>
                  <tr><th scope="row">L0 New</th><td>Every payment to this address is held until the receiver accepts with the code.</td></tr>
                  <tr><th scope="row">L1 Handshaken</th><td>After one accepted payment, payments up to the <strong>trust cap</strong> the sender chose go straight through, one direction, for 30 days. Above the cap they are held again. The sender can revoke it at any time.</td></tr>
                  <tr><th scope="row">L2 Agent payee</th><td>Only the owner&apos;s key can promote a handshaken payee, so the owner&apos;s agent may pay it directly up to a payee cap.</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section id="agent">
            <h2>Agent mandate</h2>
            <p>
              An owner can let a payments agent spend from their wallet under a mandate kept on chain: a per-payment cap, a 24-hour cap, a
              total budget and an expiry. The owner can revoke it at once.
            </p>
            <ul>
              <li>Approved payees (L2) within their caps: the agent pays directly.</li>
              <li>
                Any other address, such as an invoice with &quot;new bank details&quot;: the agent can only open a request. It is held until
                the owner approves it, and then the vendor&apos;s saved contact still has to accept with a pairing code.
              </li>
              <li>Over a cap, over budget, expired or revoked: the agent&apos;s call is refused, and the refusal is an event on Aevum.</li>
              <li>The agent can never promote a payee or widen its own limits.</li>
            </ul>
          </section>

          <section id="routes">
            <h2>Pages</h2>
            <div className="table-wrap">
              <table className="data docs-table wide">
                <tbody>
                  <tr><th scope="row"><Link href="/">/</Link></th><td>The demo: Alice sends, Bob receives, Mallory holds a lookalike of Bob&apos;s address. Split view shows all three; Reset demo puts everything back.</td></tr>
                  <tr><th scope="row"><code>/claim/&lt;id&gt;</code></th><td>The claim page a receiver opens from the link: accept as Bob (demo), as Mallory (demo) or with your own wallet.</td></tr>
                  <tr><th scope="row"><Link href="/agent">/agent</Link></th><td>The owner&apos;s console for the payments agent: mandate, payees, invoices, requests and the on-chain audit feed.</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section id="contract">
            <h2>Contract</h2>
            <div className="table-wrap">
              <table className="data docs-table">
                <tbody>
                  <tr>
                    <th scope="row">HandshakeSend</th>
                    <td>
                      <a href={`${links.explorer}/address/${CONTRACT}`} target="_blank" rel="noreferrer">
                        <code>{CONTRACT}</code>
                      </a>{" "}
                      (verified)
                    </td>
                  </tr>
                  <tr><th scope="row">Network</th><td>QDay Aevum testnet, chain 44005</td></tr>
                  <tr>
                    <th scope="row">Token</th>
                    <td>
                      tUSD8 (6 decimals){" "}
                      <a href={`${links.explorer}/address/${TUSD8_ADDRESS}`} target="_blank" rel="noreferrer">
                        <code>{TUSD8_ADDRESS}</code>
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section id="more">
            <h2>More docs</h2>
            <ul>
              <li><a href={`${REPO}#readme`} target="_blank" rel="noreferrer">README</a>: the problem, the design, known limits and how to run it.</li>
              <li><a href={doc("docs/api.md")} target="_blank" rel="noreferrer">docs/api.md</a>: the relayer and agent API.</li>
              <li><a href={doc("docs/attacks.md")} target="_blank" rel="noreferrer">docs/attacks.md</a>: the attack suite and its on-chain results.</li>
              <li><a href={doc("docs/demo-run.md")} target="_blank" rel="noreferrer">docs/demo-run.md</a>: a full demo run with transaction hashes.</li>
            </ul>
          </section>
        </article>
      </div>
    </main>
  );
}
