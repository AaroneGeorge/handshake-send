import { DemoShell } from "@/components/hs/DemoShell";
import { DemoProvider } from "@/lib/client/store";

const HOW = [
  { n: 1, title: "Send", text: "A first payment to a new address is HELD in the contract, not sent." },
  { n: 2, title: "Prove", text: "The receiver signs with the address's key and the pairing code from your link. No gas." },
  { n: 3, title: "Trust", text: "Then it is RELEASED. Later payments up to a cap go straight through for 30 days." },
];

export default function Home() {
  return (
    <main className="hs-main">
      <section className="hs-hero" aria-labelledby="hs-hero-title">
        <p className="eyebrow">Confirmation of Payee · Aevum testnet</p>
        <h1 id="hs-hero-title">
          The first payment waits until the <span className="hs-grad">real receiver</span> proves it.
        </h1>
        <p className="hs-lede">
          It is held until the receiver signs with that address&apos;s key <em>and</em> shows the pairing code from your claim link. A
          lookalike address has the key, never the code.
        </p>
        <ol className="hs-how" aria-label="How it works">
          {HOW.map((s) => (
            <li key={s.n}>
              <span className="hs-how-n" aria-hidden="true">
                {s.n}
              </span>
              <div>
                <strong>{s.title}</strong>
                <span>{s.text}</span>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <DemoProvider>
        <DemoShell />
      </DemoProvider>
    </main>
  );
}
