// Prints fresh random values for the secrets in .env.example.
import { randomBytes } from "node:crypto";
const r = (n) => randomBytes(n).toString("base64url");
console.log(`SESSION_SECRET=${r(48)}`);
console.log(`INGEST_TOKEN=${r(32)}`);
console.log(`DASHBOARD_PASSWORD=${r(18)}`);
