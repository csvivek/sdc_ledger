// Starts SDC Ledger on this computer in FAKE-DATA mode, for Playwright tests only.
//
// Safety: the two Supabase settings are forced to empty here. Next.js never lets a
// .env file replace a setting that is already present, so even if this computer
// has a .env.local with the real keys, the app cannot reach the live database.
// It then uses made-up data in the ./data folder, which we wipe first so every
// test run starts from the same fake data.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

rmSync(path.join(process.cwd(), "data"), { recursive: true, force: true });

const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", NEXT_TELEMETRY_DISABLED: "1" };
const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [nextBin, "dev", "--port", "3100"], { env, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
