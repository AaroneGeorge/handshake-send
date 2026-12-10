import type { Metadata } from "next";
import { ClaimPage } from "@/components/hs/ClaimPage";
import { DemoProvider } from "@/lib/client/store";

export const metadata: Metadata = { title: "Accept a payment" };

export default async function Page({ params }: { params: Promise<{ holdId: string }> }) {
  const { holdId } = await params;
  return (
    <main className="hs-claim-main">
      <DemoProvider>
        <ClaimPage holdId={holdId} />
      </DemoProvider>
    </main>
  );
}
