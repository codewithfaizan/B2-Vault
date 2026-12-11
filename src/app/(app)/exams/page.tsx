import type { Metadata } from "next";
import { ExamsView } from "./view";

export const metadata: Metadata = { title: "Exams" };

export default function ExamsPage() {
  return <ExamsView />;
}
