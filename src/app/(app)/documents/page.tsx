import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/app/page";
import { DocumentsPanel } from "@/components/features/documents-panel";

export const metadata: Metadata = { title: "Documents" };

export default function DocumentsPage() {
  return (
    <PageBody>
      <PageHeader title="Documents" description="Your syllabi, textbooks, past papers and notes." />
      <DocumentsPanel />
    </PageBody>
  );
}
