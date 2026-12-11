import type { Metadata } from "next";
import { AgentConsole } from "@/components/agent/AgentConsole";
import { DemoProvider } from "@/lib/client/store";

export const metadata: Metadata = { title: "Agent console" };

/** The owner console (Alice). DemoProvider polls /api/demo/state for the chain's last block (stall check). */
export default function AgentPage() {
  return (
    <DemoProvider>
      <AgentConsole />
    </DemoProvider>
  );
}
