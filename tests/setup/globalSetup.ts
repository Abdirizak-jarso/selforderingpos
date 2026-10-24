import { execSync } from "child_process";
import { loadTestEnv } from "./loadTestEnv";

export default function setup() {
  loadTestEnv();
  console.log(`[tests] target DB: ${process.env.DATABASE_URL!.replace(/:\/\/.*@/, "://***@")}`);
  execSync("npx prisma migrate deploy", { stdio: "pipe", env: process.env });
}
