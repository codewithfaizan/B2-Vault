import type { Metadata } from "next";
import { AssessmentView } from "./view";

export const metadata: Metadata = { title: "Assessment" };

export default function AssessmentPage() {
  return <AssessmentView />;
}
