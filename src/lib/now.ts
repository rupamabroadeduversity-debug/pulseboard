import { connection } from "next/server";

/** Marks the render as request-time (Cache Components) and returns the current timestamp. */
export async function requestNow(): Promise<number> {
  await connection();
  return Date.now();
}
