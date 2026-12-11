import type { Metadata } from "next";
import { AgentConsole } from "@/components/agent/AgentConsole";

export const metadata: Metadata = { title: "Agent console" };

export default function AgentPage() {
  return <AgentConsole />;
}
