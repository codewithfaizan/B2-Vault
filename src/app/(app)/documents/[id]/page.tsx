import type { Metadata } from "next";
import { DocumentView } from "./view";

export const metadata: Metadata = { title: "Document" };

export default function DocumentPage() {
  return <DocumentView />;
}
