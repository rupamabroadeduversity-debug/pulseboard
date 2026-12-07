import Link from "next/link";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <p className="text-sm font-medium text-muted">404</p>
      <h1 className="mt-1 text-xl font-semibold text-fg">Page not found</h1>
      <p className="mt-1 text-sm text-muted">The site, automation or run you’re looking for doesn’t exist.</p>
      <Link href="/" className={`${buttonClass("secondary")} mt-5`}>
        Back to overview
      </Link>
    </main>
  );
}
