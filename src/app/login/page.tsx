import { Suspense } from "react";
import { LogoMark } from "@/components/logo";
import { BRAND } from "@/lib/brand";
import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <LogoMark size={48} className="mb-4" />
          <h1 className="text-xl font-semibold tracking-tight text-fg">{BRAND.name}</h1>
          <p className="mt-1 text-sm text-muted">Sign in to view automations, GSC reports and deploys.</p>
        </div>
        <div className="rounded-xl border border-border bg-surface p-6 shadow-card">
          <Suspense>
            <LoginForm />
          </Suspense>
        </div>
      </div>
    </main>
  );
}
