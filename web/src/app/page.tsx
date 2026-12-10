import { DemoShell } from "@/components/hs/DemoShell";
import { DemoProvider } from "@/lib/client/store";

export default function Home() {
  return (
    <main className="hs-main">
      <div className="hs-intro">
        <h1>The first payment to a new address waits for a handshake.</h1>
        <p className="hs-lede">
          It is held until the receiver signs with that address&apos;s key <em>and</em> shows the pairing code from your claim link. A
          lookalike address has the key, never the code. After one handshake, payments up to a cap go straight through for 30 days.
        </p>
      </div>
      <DemoProvider>
        <DemoShell />
      </DemoProvider>
    </main>
  );
}
