/**
 * Runs once when the server starts. A production server that is missing its database URL or signing
 * secret would otherwise start fine and then fail on every request in the middle of service,
 * so refuse to start and say why.
 */
export function register() {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_RUNTIME === "edge") return;
  const problems: string[] = [];
  if (!process.env.DATABASE_URL) problems.push("DATABASE_URL is not set");
  if (!process.env.AUTH_SECRET) problems.push("AUTH_SECRET is not set");
  else if (process.env.AUTH_SECRET.length < 32) problems.push("AUTH_SECRET is too short (use at least 32 random characters)");
  if (problems.length) {
    throw new Error(`Riverside Coffee cannot start: ${problems.join("; ")}. See .env.example.`);
  }
}
