import type { Metadata } from "next";
import { StudyView } from "./view";

export const metadata: Metadata = { title: "Study session" };

export default function StudyPage() {
  return <StudyView />;
}
