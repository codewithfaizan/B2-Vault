import type { Metadata } from "next";
import { NoteView } from "./view";

export const metadata: Metadata = { title: "Note" };

export default function NotePage() {
  return <NoteView />;
}
