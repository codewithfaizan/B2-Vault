import type { Metadata } from "next";
import { ChatView } from "./view";

export const metadata: Metadata = { title: "Ask your notes" };

export default function ChatPage() {
  return <ChatView />;
}
