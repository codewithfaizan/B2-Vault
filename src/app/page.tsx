import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
        Personal AI Workspace
      </p>
      <h1 className="text-4xl font-semibold tracking-tight">Prepare for exams with your own material.</h1>
      <p className="text-lg text-muted-foreground">
        Plans, practice and progress stored on your machine. AI explains and assesses. It never decides your
        schedule.
      </p>
      <div className="flex gap-3">
        <Button asChild>
          <Link href="/login">Sign in</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/register">Create account</Link>
        </Button>
      </div>
    </main>
  );
}
