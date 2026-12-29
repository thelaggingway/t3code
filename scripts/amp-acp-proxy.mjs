#!/usr/bin/env node
// Upstream-compatible transparent ACP proxy for Amp (`amp-acp`) tailored for T3 Code.
//
// Zero fork of upstream `amp-acp` or `amp` CLI:
// - Auto-discovers and spawns the latest installed official `amp-acp` binary.
// - Passes through all upstream ACP messages, models, streaming chunks, tool calls,
//   diffs, slash commands, permissions, MCP servers, and steering untouched.
// - Augments ONLY two gaps non-destructively (auto-yielding if upstream adds them):
//   1. `session/list` + `session/load` / `session/resume` for any existing cloud/Desktop/CLI
//      Amp `T-...` thread by mapping `T-...` <-> local `S-ext-...` session files so
//      upstream `amp-acp` natively exports & replays history and continues threads.
//   2. Optional Orb `configOptions` (`orb-size`, `amp-project`, `amp-profile`) forwarded
//      to `amp-cli-shim.mjs` on new Orb executions (`-ox` / `--orb-execute`).

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const AMP_THREAD_ID_RE = /^T-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ORB_SIZE_OPTIONS = [
  { value: "default", name: "Project default", description: "Use the Amp project's default Orb size" },
  { value: "a1.tiny", name: "a1.tiny", description: "Tiny Amp cloud Orb" },
  { value: "a1.small", name: "a1.small", description: "Small Amp cloud Orb" },
  { value: "a1.medium", name: "a1.medium", description: "Medium Amp cloud Orb" },
  { value: "a1.large", name: "a1.large", description: "Large Amp cloud Orb" },
  { value: "a1.xxlarge", name: "a1.xxlarge", description: "XX-Large Amp cloud Orb" },
  { value: "a1.3xlarge", name: "a1.3xlarge", description: "3X-Large Amp cloud Orb" },
];

const EXTRA_OPTION_IDS = new Set(["orb-size", "amp-project", "amp-profile"]);

function getStateSessionsDir() {
  const xdgState = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  return path.join(xdgState, "amp-acp", "sessions");
}

function compareSemverDesc(a, b) {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function findUpstreamAmpAcpBinary() {
  if (process.env.AMP_ACP_BIN && fs.existsSync(process.env.AMP_ACP_BIN)) {
    return process.env.AMP_ACP_BIN;
  }
  const archDir = process.arch === "arm64" ? "linux-aarch64" : "linux-x86_64";
  const t3ToolsDir = path.join(os.homedir(), ".t3", "tools", "amp-acp");
  try {
    if (fs.existsSync(t3ToolsDir)) {
      const versions = fs
        .readdirSync(t3ToolsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort(compareSemverDesc);
      for (const ver of versions) {
        const candidate = path.join(t3ToolsDir, ver, archDir, "amp-acp");
        if (fs.existsSync(candidate)) return candidate;
        const macCandidate = path.join(t3ToolsDir, ver, "darwin-aarch64", "amp-acp");
        if (fs.existsSync(macCandidate)) return macCandidate;
      }
    }
  } catch {
    // ignore
  }

  const localBin = path.join(os.homedir(), ".local", "bin", "amp-acp");
  if (fs.existsSync(localBin)) return localBin;

  return "amp-acp";
}

function findRealAmpCli(shimPath) {
  if (process.env.AMP_REAL_CLI_PATH && fs.existsSync(process.env.AMP_REAL_CLI_PATH)) {
    return process.env.AMP_REAL_CLI_PATH;
  }
  const pathEnv = process.env.PATH || "";
  const resolvedShim = (() => {
    try {
      return fs.realpathSync(shimPath);
    } catch {
      return shimPath;
    }
  })();

  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, "amp");
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const real = fs.realpathSync(candidate);
      if (real !== resolvedShim) return candidate;
    } catch {
      // continue
    }
  }
  return "/usr/bin/amp";
}

function runExecFile(cmd, args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, stdout: stdout || "", stderr: stderr || err.message });
        return;
      }
      resolve({ ok: true, stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

// Cached Amp CLI catalog (projects + Chrome profiles)
const catalogCache = {
  fetchedAt: 0,
  projects: [],
  profiles: [],
  inflight: null,
};

async function refreshCatalog(realAmp) {
  const now = Date.now();
  if (now - catalogCache.fetchedAt < 60_000 && catalogCache.fetchedAt > 0) {
    return catalogCache;
  }
  if (catalogCache.inflight) return catalogCache.inflight;

  catalogCache.inflight = (async () => {
    try {
      const [projRes, profRes] = await Promise.all([
        runExecFile(realAmp, ["projects", "list", "--json"], 6000),
        runExecFile(realAmp, ["profile", "list"], 6000),
      ]);

      if (projRes.ok && projRes.stdout.trim()) {
        try {
          const parsed = JSON.parse(projRes.stdout);
          if (Array.isArray(parsed)) {
            catalogCache.projects = parsed
              .filter((p) => p && !p.archived && typeof p.name === "string")
              .map((p) => {
                const slug = p.namespace ? `${p.namespace}/${p.name}` : p.name;
                return {
                  value: slug,
                  name: p.name,
                  description: p.repositoryURL || p.description || slug,
                };
              });
          }
        } catch {
          // ignore parse error
        }
      }

      if (profRes.ok && profRes.stdout.trim()) {
        const profiles = [];
        for (const rawLine of profRes.stdout.split("\n")) {
          const line = rawLine.trim();
          if (!line) continue;
          // Format: "<name>  <uuid>  (saved ..., agent can select)"
          const m = /^(?:\*\s*)?(.+?)\s{2,}([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\s+(.*))?$/i.exec(line);
          if (m) {
            const name = m[1].trim();
            const id = m[2].trim();
            const meta = (m[3] || "").trim();
            profiles.push({
              value: name,
              name,
              description: meta ? `${id.slice(0, 8)} ${meta}` : id.slice(0, 8),
            });
          }
        }
        catalogCache.profiles = profiles;
      }

      catalogCache.fetchedAt = Date.now();
    } finally {
      catalogCache.inflight = null;
    }
    return catalogCache;
  })();

  return catalogCache.inflight;
}

// Per-session extra option state & T-... <-> S-... session aliases
const externalToInternal = new Map(); // T-... -> S-...
const internalToExternal = new Map(); // S-... -> T-...
const sessionExtraOptions = new Map(); // externalOrInternalSessionId -> { orbSize, ampProject, ampProfile }

const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "amp-acp-proxy-"));
const proxyStateFile = path.join(tmpStateDir, "active-options.json");

function writeShimState(opts) {
  try {
    const tmp = `${proxyStateFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(opts), "utf8");
    fs.renameSync(tmp, proxyStateFile);
  } catch {
    // ignore
  }
}

function getSessionExtras(sessionId) {
  let entry = sessionExtraOptions.get(sessionId);
  if (!entry) {
    entry = { orbSize: "default", ampProject: "auto", ampProfile: "none" };
    sessionExtraOptions.set(sessionId, entry);
  }
  return entry;
}

function augmentConfigOptions(baseOptions, sessionId) {
  const list = Array.isArray(baseOptions) ? [...baseOptions] : [];
  const existingIds = new Set(list.map((o) => o && o.id).filter(Boolean));
  const extras = getSessionExtras(sessionId);

  if (!existingIds.has("orb-size")) {
    list.push({
      type: "select",
      id: "orb-size",
      name: "Orb Size",
      description: "Cloud Amp Orb size when running with Execution Environment = Orb.",
      currentValue: extras.orbSize,
      options: ORB_SIZE_OPTIONS,
    });
  }

  if (!existingIds.has("amp-project")) {
    const projectOptions = [
      { value: "auto", name: "Auto (from Git remote)", description: "Infer Amp project from current workspace Git remotes" },
      ...catalogCache.projects,
    ];
    list.push({
      type: "select",
      id: "amp-project",
      name: "Amp Project",
      description: "Amp cloud project for new Orb threads (--project).",
      currentValue: extras.ampProject,
      options: projectOptions,
    });
  }

  if (!existingIds.has("amp-profile") && catalogCache.profiles.length > 0) {
    const profileOptions = [
      { value: "none", name: "Clean Chrome", description: "Start Orb Desktop Chrome without a saved profile" },
      ...catalogCache.profiles,
    ];
    list.push({
      type: "select",
      id: "amp-profile",
      name: "Orb Profile",
      description: "Saved Amp Chrome profile (sign-ins & cookies) for Orb Desktop.",
      currentValue: extras.ampProfile,
      options: profileOptions,
    });
  }

  return list;
}

function scanLocalSessionMappings() {
  const dir = getStateSessionsDir();
  const threadIdToSession = new Map();
  try {
    if (!fs.existsSync(dir)) return threadIdToSession;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        if (parsed && typeof parsed.threadId === "string" && typeof parsed.sessionId === "string") {
          threadIdToSession.set(parsed.threadId, parsed.sessionId);
        }
      } catch {
        // ignore malformed file
      }
    }
  } catch {
    // ignore
  }
  return threadIdToSession;
}

async function ensureInternalSessionForAmpThread(ampThreadId, cwd, realAmp) {
  const cached = externalToInternal.get(ampThreadId);
  if (cached) return cached;

  const existing = scanLocalSessionMappings();
  const found = existing.get(ampThreadId);
  if (found) {
    externalToInternal.set(ampThreadId, found);
    internalToExternal.set(found, ampThreadId);
    return found;
  }

  // Detect executor & title from `amp threads export` (fast, non-fatal fallback)
  let executor = "local";
  let title = `Amp ${ampThreadId.slice(0, 10)}`;
  let updatedAt = new Date().toISOString();
  const exp = await runExecFile(realAmp, ["threads", "export", ampThreadId], 8000);
  if (exp.ok && exp.stdout.trim()) {
    try {
      const data = JSON.parse(exp.stdout);
      if (data?.meta?.executorType === "sandbox") executor = "orb";
      if (typeof data?.title === "string" && data.title.trim()) title = data.title.trim();
      if (typeof data?.updatedAt === "string" && data.updatedAt) updatedAt = data.updatedAt;
    } catch {
      // ignore
    }
  }

  const compact = ampThreadId.replace(/^T-/i, "").replace(/[^a-z0-9]/gi, "").toLowerCase().padEnd(14, "0");
  const sId = `S-e${compact.slice(0, 7)}-${compact.slice(7, 13)}`;
  const dir = getStateSessionsDir();
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${sId}.json`);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(
      filePath,
      JSON.stringify(
        {
          sessionId: sId,
          threadId: ampThreadId,
          mode: "default",
          effort: "auto",
          executor,
          cwd: cwd || process.cwd(),
          title,
          updatedAt,
        },
        null,
        2,
      ),
      "utf8",
    );
  }
  externalToInternal.set(ampThreadId, sId);
  internalToExternal.set(sId, ampThreadId);
  return sId;
}

// Track pending client -> upstream request metadata so we can augment responses cleanly.
const pendingRequests = new Map(); // idKey -> { method, params, externalSessionId }
const sessionBaseConfigOptions = new Map(); // externalSessionId -> last upstream configOptions[]

const shimPath = path.join(__dirname, "amp-cli-shim.mjs");
const realAmp = findRealAmpCli(shimPath);
const ampAcpBin = findUpstreamAmpAcpBinary();

const childEnv = {
  ...process.env,
  AMP_CLI_PATH: shimPath,
  AMP_REAL_CLI_PATH: realAmp,
  AMP_ACP_PROXY_STATE_FILE: proxyStateFile,
};

// Warm catalog asynchronously right at startup
void refreshCatalog(realAmp);

const child = spawn(ampAcpBin, process.argv.slice(2), {
  env: childEnv,
  stdio: ["pipe", "pipe", "inherit"],
});

function sendToClient(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendToUpstream(msg) {
  if (!child.stdin.destroyed) {
    child.stdin.write(`${JSON.stringify(msg)}\n`);
  }
}

function cleanup() {
  try {
    fs.rmSync(tmpStateDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    try {
      child.kill(sig);
    } catch {
      // ignore
    }
    cleanup();
  });
}

child.on("error", (err) => {
  process.stderr.write(`[amp-acp-proxy] failed to spawn upstream amp-acp (${ampAcpBin}): ${err.message}\n`);
  cleanup();
  process.exit(127);
});

child.on("exit", (code, signal) => {
  cleanup();
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

// Client (T3 Code) -> Upstream (`amp-acp`)
const clientRl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
clientRl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    sendToUpstream(line);
    return;
  }

  // Response to an upstream-initiated server->client request (e.g. permission prompt): pass through
  if (msg.method === undefined) {
    sendToUpstream(msg);
    return;
  }

  const method = msg.method;
  const params = msg.params && typeof msg.params === "object" ? { ...msg.params } : msg.params;
  const hasId = msg.id !== undefined && msg.id !== null;
  const idKey = hasId ? String(msg.id) : null;

  // Intercept our custom augmented configOptions (`orb-size`, `amp-project`, `amp-profile`)
  if (
    method === "session/set_config_option" &&
    params &&
    typeof params.configId === "string" &&
    EXTRA_OPTION_IDS.has(params.configId)
  ) {
    const extSid = String(params.sessionId || "");
    const baseOpts = sessionBaseConfigOptions.get(extSid) || [];
    // If upstream actually advertised this option itself, forward to upstream!
    const upstreamOwnsIt = baseOpts.some((o) => o && o.id === params.configId);
    if (!upstreamOwnsIt) {
      const extras = getSessionExtras(extSid);
      const value = String(params.value ?? "");
      if (params.configId === "orb-size") extras.orbSize = value || "default";
      if (params.configId === "amp-project") extras.ampProject = value || "auto";
      if (params.configId === "amp-profile") extras.ampProfile = value || "none";
      writeShimState(extras);
      if (hasId) {
        sendToClient({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            configOptions: augmentConfigOptions(baseOpts, extSid),
          },
        });
      }
      return;
    }
  }

  // Ensure catalog is fresh before session creation/load
  if (method === "session/new" || method === "session/load" || method === "session/resume") {
    await refreshCatalog(realAmp);
  }

  let externalSessionId = null;

  // Map cloud `T-...` sessionId -> local `S-...` mapping for upstream `amp-acp`
  if (params && typeof params.sessionId === "string") {
    const rawSid = params.sessionId;
    if (AMP_THREAD_ID_RE.test(rawSid)) {
      externalSessionId = rawSid;
      if (method === "session/load" || method === "session/resume") {
        params.sessionId = await ensureInternalSessionForAmpThread(rawSid, params.cwd, realAmp);
      } else if (externalToInternal.has(rawSid)) {
        params.sessionId = externalToInternal.get(rawSid);
      }
    } else if (internalToExternal.has(rawSid)) {
      externalSessionId = internalToExternal.get(rawSid);
    } else {
      externalSessionId = rawSid;
    }

    // Sync shim state right before executing a prompt
    if (method === "session/prompt") {
      writeShimState(getSessionExtras(externalSessionId));
    }
  }

  if (idKey !== null) {
    pendingRequests.set(idKey, { method, params, externalSessionId });
  }

  sendToUpstream({ ...msg, ...(params !== undefined ? { params } : {}) });
});

// Upstream (`amp-acp`) -> Client (T3 Code)
const upstreamRl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
upstreamRl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    process.stdout.write(`${line}\n`);
    return;
  }

  // Notifications & upstream->client requests (e.g. session/update, session/request_permission)
  if (msg.method !== undefined) {
    const params = msg.params && typeof msg.params === "object" ? { ...msg.params } : msg.params;
    if (params && typeof params.sessionId === "string") {
      const mappedExt = internalToExternal.get(params.sessionId);
      if (mappedExt) {
        params.sessionId = mappedExt;
      }
      const sid = params.sessionId;
      if (
        msg.method === "session/update" &&
        params.update &&
        params.update.sessionUpdate === "config_option_update" &&
        Array.isArray(params.update.configOptions)
      ) {
        sessionBaseConfigOptions.set(sid, params.update.configOptions);
        params.update = {
          ...params.update,
          configOptions: augmentConfigOptions(params.update.configOptions, sid),
        };
      }
    }
    sendToClient({ ...msg, ...(params !== undefined ? { params } : {}) });
    return;
  }

  // Responses to client requests
  const idKey = msg.id !== undefined && msg.id !== null ? String(msg.id) : null;
  const reqInfo = idKey !== null ? pendingRequests.get(idKey) : null;
  if (idKey !== null) pendingRequests.delete(idKey);

  if (!reqInfo || msg.error || !msg.result || typeof msg.result !== "object") {
    sendToClient(msg);
    return;
  }

  const result = { ...msg.result };

  // Augment configOptions on session/new, session/load, session/resume, session/set_config_option
  if (
    reqInfo.method === "session/new" ||
    reqInfo.method === "session/load" ||
    reqInfo.method === "session/resume" ||
    reqInfo.method === "session/set_config_option"
  ) {
    const sid =
      reqInfo.externalSessionId ||
      (typeof result.sessionId === "string"
        ? internalToExternal.get(result.sessionId) || result.sessionId
        : "");
    if (typeof result.sessionId === "string" && internalToExternal.has(result.sessionId)) {
      result.sessionId = internalToExternal.get(result.sessionId);
    }
    if (Array.isArray(result.configOptions)) {
      sessionBaseConfigOptions.set(sid, result.configOptions);
      result.configOptions = augmentConfigOptions(result.configOptions, sid);
    }
    sendToClient({ ...msg, result });
    return;
  }

  // Merge Amp cloud/CLI threads (`T-...`) into `session/list`
  if (reqInfo.method === "session/list") {
    const existingSessions = Array.isArray(result.sessions) ? [...result.sessions] : [];
    const localMappings = scanLocalSessionMappings();
    const mappedThreadIds = new Set(localMappings.keys());
    const seenSessionIds = new Set(existingSessions.map((s) => s && s.sessionId).filter(Boolean));

    const cloudRes = await runExecFile(realAmp, ["threads", "list", "--json", "--limit", "60"], 5000);
    if (cloudRes.ok && cloudRes.stdout.trim()) {
      try {
        const threads = JSON.parse(cloudRes.stdout);
        if (Array.isArray(threads)) {
          const fallbackCwd = reqInfo.params?.cwd || process.cwd();
          for (const t of threads) {
            if (!t || typeof t.id !== "string" || !AMP_THREAD_ID_RE.test(t.id)) continue;
            if (mappedThreadIds.has(t.id) || seenSessionIds.has(t.id)) continue;
            seenSessionIds.add(t.id);
            existingSessions.push({
              sessionId: t.id,
              cwd: fallbackCwd,
              title: typeof t.title === "string" && t.title.trim() ? t.title.trim() : t.id,
              updatedAt: typeof t.updated === "string" ? t.updated : undefined,
            });
          }
        }
      } catch {
        // ignore JSON parse errors
      }
    }
    result.sessions = existingSessions;
    sendToClient({ ...msg, result });
    return;
  }

  sendToClient({ ...msg, result });
});
