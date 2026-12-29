#!/usr/bin/env node
// Transparent wrapper around the official upstream `amp` CLI used by `amp-acp-proxy.mjs`.
// Only injects optional Orb creation flags (`--orb-size`, `--project`, `--profile`)
// when:
//   1. `amp-acp` is starting a NEW Orb execution (`-ox` or `--orb-execute`, NOT `threads continue`),
//   2. the user explicitly selected a non-default option via ACP configOptions, and
//   3. upstream `amp-acp` did not already pass that flag itself (future-proof!).
// All other invocations pass through verbatim to the real `amp` binary.

import { spawn } from "node:child_process";
import fs from "node:fs";

const realAmp = process.env.AMP_REAL_CLI_PATH || "amp";
const stateFile = process.env.AMP_ACP_PROXY_STATE_FILE || "";
const argv = process.argv.slice(2);

function hasFlag(args, ...names) {
  for (const a of args) {
    for (const name of names) {
      if (a === name || a.startsWith(`${name}=`)) return true;
    }
  }
  return false;
}

function readProxyState() {
  if (!stateFile) return null;
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

const isOrbExecute = hasFlag(argv, "-ox", "--orb-execute");
const isContinue = argv[0] === "threads" && argv[1] === "continue";
const extraArgs = [];

if (isOrbExecute && !isContinue) {
  const state = readProxyState();
  if (state && typeof state === "object") {
    const orbSize = typeof state.orbSize === "string" ? state.orbSize.trim() : "";
    const ampProject = typeof state.ampProject === "string" ? state.ampProject.trim() : "";
    const ampProfile = typeof state.ampProfile === "string" ? state.ampProfile.trim() : "";

    if (orbSize && orbSize !== "default" && !hasFlag(argv, "--orb-size")) {
      extraArgs.push("--orb-size", orbSize);
    }
    if (ampProject && ampProject !== "auto" && !hasFlag(argv, "--project")) {
      extraArgs.push("--project", ampProject);
    }
    if (ampProfile && ampProfile !== "none" && !hasFlag(argv, "--profile")) {
      extraArgs.push("--profile", ampProfile);
    }
  }
}

const finalArgs = extraArgs.length > 0 ? [...extraArgs, ...argv] : argv;
const child = spawn(realAmp, finalArgs, {
  stdio: "inherit",
  env: process.env,
});

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    try {
      child.kill(sig);
    } catch {
      // ignore
    }
  });
}

child.on("error", (err) => {
  process.stderr.write(`[amp-cli-shim] failed to spawn ${realAmp}: ${err.message}\n`);
  process.exit(127);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
