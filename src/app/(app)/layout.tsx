import { Suspense } from "react";
import { SideNav } from "@/components/app/nav";
import { LoadingState, PageBody } from "@/components/app/page";
import { UserProvider } from "@/components/app/user-context";
import { requirePageUser } from "@/server/auth/current-user";
import { toMeDto } from "@/server/auth/service";

/** Validates the session server-side (the proxy only checks that a cookie exists). */
async function SignedIn({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const me = toMeDto(user);
  return (
    <UserProvider user={me}>
      <div className="flex min-h-screen w-full">
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r bg-sidebar md:block">
          <SideNav />
        </aside>
        <details className="border-b md:hidden">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Menu</summary>
          <SideNav />
        </details>
        <main id="main" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </UserProvider>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <Suspense
        fallback={
          <PageBody>
            <LoadingState label="Loading your workspace…" />
          </PageBody>
        }
      >
        <SignedIn>{children}</SignedIn>
      </Suspense>
    </>
  );
}
