"use client";

import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { login } from "@/lib/actions";
import { Button, Field, Input } from "@/components/ui";
import { Notice } from "@/components/actions-ui";

export function LoginForm() {
  const next = useSearchParams().get("next") ?? "/";
  const [state, action, pending] = useActionState(login, null);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Password">
        <Input type="password" name="password" required autoFocus autoComplete="current-password" />
      </Field>
      <Notice state={state} />
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : null}
        Sign in
      </Button>
    </form>
  );
}
