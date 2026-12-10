export default function Home() {
  return (
    <main style={{ maxWidth: 720, margin: "64px auto", padding: "0 20px", lineHeight: 1.6 }}>
      <h1>Handshake Send</h1>
      <p>
        Confirmation of Payee for stablecoins on Aevum testnet. The first payment to a new address is held until the
        receiver proves they are the payee you meant; until then you can cancel, and it refunds itself on timeout.
      </p>
      <p>The live demo is being deployed. Check back shortly.</p>
    </main>
  );
}
