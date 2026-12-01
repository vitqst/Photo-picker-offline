import { spawnSync } from "node:child_process";

if (process.env.GITHUB_ACTIONS === "true") {
  for (const args of [["install", "--with-deps", "chromium", "webkit"], ["test"]]) {
    const result = spawnSync("npx", ["playwright", ...args], { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
