"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bot,
  BookOpen,
  CalendarCheck,
  ClipboardCheck,
  FileText,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  NotebookPen,
  Settings,
  Timer,
} from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useUser } from "./user-context";

export const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/today", label: "Today", icon: CalendarCheck },
  { href: "/exams", label: "Exams", icon: GraduationCap },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/study", label: "Study session", icon: Timer },
  { href: "/assessments", label: "Assessments", icon: ClipboardCheck },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/chat", label: "Ask your notes", icon: MessageSquare },
  { href: "/notes", label: "Notes", icon: NotebookPen },
  { href: "/agent", label: "Agent & jobs", icon: Bot },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export function SideNav() {
  const pathname = usePathname();
  const user = useUser();
  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    // Full page load: the client router keeps earlier pages alive (hidden) for fast back/forward;
    // after sign-out none of the previous user's screens or form state may survive.
    window.location.replace("/login");
  }
  return (
    <nav aria-label="Main" className="flex h-full flex-col gap-1 p-3">
      <Link href="/dashboard" className="mb-3 flex items-center gap-2 px-2 py-1 font-semibold">
        <BookOpen className="size-5" aria-hidden />
        <span>Study Workspace</span>
      </Link>
      <ul className="flex flex-1 flex-col gap-0.5">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  active
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 border-t pt-3">
        <p className="truncate px-2.5 text-sm font-medium" title={user.email}>
          {user.displayName}
        </p>
        <p className="truncate px-2.5 text-xs text-muted-foreground">{user.email}</p>
        <button
          type="button"
          onClick={logout}
          className="mt-2 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-accent/60 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <LogOut className="size-4" aria-hidden />
          Sign out
        </button>
      </div>
    </nav>
  );
}
