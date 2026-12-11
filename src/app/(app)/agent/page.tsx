import type { Metadata } from "next";
import { AgentView } from "./view";

export const metadata: Metadata = { title: "Agent & jobs" };

export default function AgentPage() {
  return <AgentView />;
}
