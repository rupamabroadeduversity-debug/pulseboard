import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";

export async function getState(key: string): Promise<string | null> {
  const [row] = await db().select({ value: schema.appState.value }).from(schema.appState).where(eq(schema.appState.key, key));
  return row?.value ?? null;
}

export async function setState(key: string, value: string) {
  await db()
    .insert(schema.appState)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.appState.key, set: { value, updatedAt: new Date() } });
}

export async function deleteState(key: string) {
  await db().delete(schema.appState).where(eq(schema.appState.key, key));
}

/**
 * Fixed-window rate limit stored in the database, so it holds across serverless instances.
 * Returns the ms until the window resets when the limit is exceeded, otherwise null.
 */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<number | null> {
  const now = Date.now();
  const raw = await getState(`rl:${key}`);
  let s: { count: number; resetAt: number } = { count: 0, resetAt: now + windowMs };
  try {
    if (raw) {
      const parsed = JSON.parse(raw) as typeof s;
      if (parsed.resetAt > now) s = parsed;
    }
  } catch {}
  if (s.count >= limit) return s.resetAt - now;
  s.count++;
  await setState(`rl:${key}`, JSON.stringify(s));
  return null;
}
