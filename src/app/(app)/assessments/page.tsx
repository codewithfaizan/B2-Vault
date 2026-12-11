import type { Metadata } from "next";
import { AssessmentsView } from "./view";

export const metadata: Metadata = { title: "Assessments" };

export default function AssessmentsPage() {
  return <AssessmentsView />;
}
