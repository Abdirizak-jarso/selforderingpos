import { execSync } from "child_process";
import { loadTestEnv } from "./loadTestEnv";

export default function setup() {
  loadTestEnv();
  execSync("npx prisma migrate deploy", { stdio: "pipe", env: process.env });
}
