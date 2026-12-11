import type { Metadata } from "next";
import { ExamView } from "./view";

export const metadata: Metadata = { title: "Exam" };

export default function ExamPage() {
  return <ExamView />;
}
