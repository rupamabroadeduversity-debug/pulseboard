import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { LogOut } from "lucide-react";
import { FeedbackProvider } from "@/components/feedback";
import { Logo } from "@/components/logo";
import { ActiveNavLinks, MobileNav, NavLinks, SiteLink, ThemeToggle } from "@/components/nav";
import { Skeleton } from "@/components/ui";
import { listAutomations, listSites } from "@/lib/db/queries";
import { logout } from "@/lib/actions";

function Brand() {
  return (
    <Link href="/" className="flex items-center px-1">
      <Logo />
    </Link>
  );
}

async function SiteList() {
  await connection();
  const [sites, automations] = await Promise.all([listSites(), listAutomations()]);
  if (!sites.length) return <p className="px-2.5 text-xs text-muted">No sites yet</p>;
  return (
    <ul className="space-y-0.5">
      {sites.map((s) => {
        const statuses = automations.filter((a) => a.site.id === s.id && a.automation.enabled).map((a) => a.automation.lastStatus);
        const dot = statuses.includes("failed")
          ? "bg-bad"
          : statuses.includes("warning")
            ? "bg-warn"
            : statuses.some((x) => x === "success")
              ? "bg-good"
              : "bg-subtle";
        return (
          <li key={s.id}>
            <SiteLink href={`/sites/${s.slug}`} name={s.name} dotClass={dot} />
          </li>
        );
      })}
    </ul>
  );
}

function SidebarBody() {
  return (
    <nav className="flex flex-col gap-6" aria-label="Main">
      <Suspense fallback={<NavLinks />}>
        <ActiveNavLinks />
      </Suspense>
      <div>
        <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">Sites</div>
        <Suspense
          fallback={
            <div className="space-y-2 px-2.5">
              <Skeleton className="h-5" />
              <Skeleton className="h-5" />
              <Skeleton className="h-5" />
            </div>
          }
        >
          <SiteList />
        </Suspense>
      </div>
    </nav>
  );
}

function LogoutButton() {
  return (
    <form action={logout}>
      <button
        type="submit"
        className="inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut className="size-4" />
      </button>
    </form>
  );
}

export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-screen lg:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-border px-4">
          <Brand />
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <SidebarBody />
        </div>
        <div className="flex items-center justify-between border-t border-border px-4 py-3">
          <span className="text-xs text-muted">Signed in as admin</span>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <LogoutButton />
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
        <Brand />
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <LogoutButton />
          <MobileNav>
            <SidebarBody />
          </MobileNav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <FeedbackProvider>{children}</FeedbackProvider>
      </main>
    </div>
  );
}
