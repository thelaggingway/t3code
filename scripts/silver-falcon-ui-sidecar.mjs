#!/usr/bin/env node
/**
 * Lean Silver Falcon UI Sidecar (:3774)
 * - Serves the built silver-falcon-ui frontend bundle (apps/web/dist)
 * - Proxies all T3 Code API & WebSocket traffic to 127.0.0.1:3773
 * - Provides cross-device /api/custom-workspace sync
 * - Provides zero-LLM /api/projects-fs/* provisioning, git status, fetch-all, and MEMORY.md
 * - Bridges /api/sentinel/* to local t3-sentinel (127.0.0.1:8080) using local CONTROL_SECRET
 * - Triggers ~/.local/bin/bifrost-models-sync via POST /api/bifrost/sync
 *
 * Pure Node.js (zero npm dependencies). Binds to 127.0.0.1:3774 by default.
 */

import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const HOME = os.homedir();
const LISTEN_HOST = process.env.T3_SIDECAR_HOST || "127.0.0.1";
const LISTEN_PORT = Number(process.env.T3_SIDECAR_PORT || "3774");
const UPSTREAM_HOST = process.env.T3_UPSTREAM_HOST || "127.0.0.1";
const UPSTREAM_PORT = Number(process.env.T3_UPSTREAM_PORT || "3773");
const DIST_DIR =
  process.env.T3_WEB_DIST ||
  path.join(HOME, ".local", "share", "t3-silver-falcon-ui", "dist");
const WORKSPACE_SYNC_FILE =
  process.env.T3_WORKSPACE_SYNC_FILE ||
  path.join(HOME, ".t3", "userdata", "custom-workspace.json");
const DEFAULT_PROJECTS_ROOT =
  process.env.T3_PROJECTS_ROOT || path.join(HOME, "Project Workspace");
const SENTINEL_BASE = process.env.T3_SENTINEL_URL || "http://127.0.0.1:8080";
const SENTINEL_ENV_FILE =
  process.env.T3_SENTINEL_ENV || path.join(HOME, ".config", "t3-sentinel", "env");
const SENTINEL_CONTROL_URL =
  process.env.T3_SENTINEL_CONTROL_URL || "https://instabox-sf-ctrl.laggingway.com";
const BIFROST_SYNC_BIN =
  process.env.T3_BIFROST_SYNC_BIN || path.join(HOME, ".local", "bin", "bifrost-models-sync");

const ALLOWED_ROOTS = [path.resolve(HOME), path.resolve("/srv")];
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

// Ensure default Project Workspace directory exists on boot
fs.mkdirSync(DEFAULT_PROJECTS_ROOT, { recursive: true });
fs.mkdirSync(path.dirname(WORKSPACE_SYNC_FILE), { recursive: true });

let ghReposCache = { at: 0, repos: [] };

function isAllowedPath(candidate) {
  const resolved = path.resolve(candidate);
  return ALLOWED_ROOTS.some(
    (root) => resolved === root || resolved.startsWith(`${root}${path.sep}`),
  );
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

function readSentinelControlSecret() {
  try {
    const raw = fs.readFileSync(SENTINEL_ENV_FILE, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = /^CONTROL_SECRET=(.+)$/.exec(line.trim());
      if (m?.[1]) return m[1].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    // ignore
  }
  return process.env.CONTROL_SECRET || "";
}

async function callSentinel(method, apiPath, body) {
  const secret = readSentinelControlSecret();
  const headers = { "Content-Type": "application/json" };
  if (secret) headers.Authorization = `Bearer ${secret}`;
  const res = await fetch(`${SENTINEL_BASE}${apiPath}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, ok: res.ok, data: parsed };
}

async function runCmd(bin, args, opts = {}) {
  const env = {
    ...process.env,
    PATH: `${path.join(HOME, ".local", "share", "mise", "shims")}:${path.join(HOME, ".local", "bin")}:${process.env.PATH || "/usr/local/bin:/usr/bin:/bin"}`,
  };
  const { stdout, stderr } = await execFileAsync(bin, args, {
    timeout: opts.timeoutMs ?? 120_000,
    maxBuffer: 8 * 1024 * 1024,
    cwd: opts.cwd,
    env,
  });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

async function inspectGitRepo(dirPath, dirName) {
  try {
    const { stdout: branch } = await runCmd("git", ["-C", dirPath, "rev-parse", "--abbrev-ref", "HEAD"]);
    const { stdout: statusOut } = await runCmd("git", ["-C", dirPath, "status", "--porcelain"]);
    const { stdout: remoteOut } = await runCmd("git", [
      "-C",
      dirPath,
      "remote",
      "get-url",
      "origin",
    ]).catch(() => ({ stdout: "" }));
    const { stdout: lastCommit } = await runCmd("git", [
      "-C",
      dirPath,
      "log",
      "-1",
      "--format=%h %s (%cr)",
    ]).catch(() => ({ stdout: "" }));

    const changedFiles = statusOut ? statusOut.split("\n").filter(Boolean).length : 0;
    const repoClean = remoteOut
      .replace(/^https?:\/\/github\.com\//, "")
      .replace(/^git@github\.com:/, "")
      .replace(/\.git$/, "");

    return {
      dirName,
      path: dirPath,
      repo: repoClean || dirName,
      branch: branch || "HEAD",
      dirty: changedFiles > 0,
      changedFiles,
      lastCommit,
    };
  } catch {
    return null;
  }
}

async function listGitReposInRoot(rootPath) {
  const results = [];
  if (fs.existsSync(path.join(rootPath, ".git"))) {
    const rootInfo = await inspectGitRepo(rootPath, path.basename(rootPath));
    if (rootInfo) results.push(rootInfo);
  }
  const entries = await fsp.readdir(rootPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const sub = path.join(rootPath, entry.name);
    if (fs.existsSync(path.join(sub, ".git"))) {
      const info = await inspectGitRepo(sub, entry.name);
      if (info) results.push(info);
    }
  }
  return results;
}

async function handleCustomApi(req, res, url) {
  const pathname = url.pathname;

  // 1. Cross-device workspace sync
  if (pathname === "/api/custom-workspace") {
    if (req.method === "GET") {
      try {
        const raw = await fsp.readFile(WORKSPACE_SYNC_FILE, "utf8");
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(raw);
      } catch {
        res.writeHead(204);
        res.end();
      }
      return true;
    }
    if (req.method === "PUT") {
      try {
        const body = await readJsonBody(req, 8 * 1024 * 1024);
        const tmp = `${WORKSPACE_SYNC_FILE}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(body), "utf8");
        await fsp.rename(tmp, WORKSPACE_SYNC_FILE);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid payload" });
      }
      return true;
    }
  }

  // 2. Projects FS: defaults
  if (pathname === "/api/projects-fs/defaults" && req.method === "GET") {
    await fsp.mkdir(DEFAULT_PROJECTS_ROOT, { recursive: true });
    sendJson(res, 200, {
      homeDir: HOME,
      defaultParentDir: DEFAULT_PROJECTS_ROOT,
      hostLabel: os.hostname(),
      sentinelControlUrl: SENTINEL_CONTROL_URL,
    });
    return true;
  }

  // 3. Projects FS: browse host directories
  if (pathname === "/api/projects-fs/dirs" && req.method === "GET") {
    const requested = url.searchParams.get("path") || DEFAULT_PROJECTS_ROOT;
    const resolved = path.resolve(requested);
    if (!isAllowedPath(resolved)) {
      sendJson(res, 403, { error: "Path outside allowed workspace roots" });
      return true;
    }
    try {
      const entries = await fsp.readdir(resolved, { withFileTypes: true });
      const dirs = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
      const parentCandidate = path.dirname(resolved);
      sendJson(res, 200, {
        path: resolved,
        parent: parentCandidate !== resolved && isAllowedPath(parentCandidate) ? parentCandidate : null,
        dirs,
      });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Cannot read directory" });
    }
    return true;
  }

  // 4. Projects FS: live GitHub repo picker via gh CLI
  if (pathname === "/api/projects-fs/github-repos" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const now = Date.now();
    if (now - ghReposCache.at > 60_000 || ghReposCache.repos.length === 0) {
      try {
        const { stdout } = await runCmd("gh", [
          "repo",
          "list",
          "--limit",
          "100",
          "--json",
          "nameWithOwner,description,defaultBranchRef,isPrivate,updatedAt",
        ]);
        const raw = JSON.parse(stdout || "[]");
        ghReposCache = {
          at: now,
          repos: Array.isArray(raw)
            ? raw.map((r) => ({
                fullName: String(r.nameWithOwner || ""),
                description: String(r.description || ""),
                defaultBranch: String(r.defaultBranchRef?.name || ""),
                isPrivate: Boolean(r.isPrivate),
                updatedAt: String(r.updatedAt || ""),
              }))
            : [],
        };
      } catch (err) {
        sendJson(res, 502, {
          error: err instanceof Error ? err.message : "gh repo list failed",
          repos: [],
        });
        return true;
      }
    }
    const filtered = q
      ? ghReposCache.repos.filter(
          (r) => r.fullName.toLowerCase().includes(q) || r.description.toLowerCase().includes(q),
        )
      : ghReposCache.repos;
    sendJson(res, 200, { repos: filtered });
    return true;
  }

  // 5. Projects FS: deterministic zero-LLM provision & clone
  if (pathname === "/api/projects-fs/provision" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const parentDir = path.resolve(String(body.parentDir || DEFAULT_PROJECTS_ROOT));
      const slug = String(body.slug || "").trim().toLowerCase();
      const name = String(body.name || slug).trim();
      const goal = String(body.goal || "").trim();
      const reposInput = Array.isArray(body.repos) ? body.repos : [];

      if (!isAllowedPath(parentDir)) {
        sendJson(res, 403, { error: "Parent directory must be under home or /srv" });
        return true;
      }
      if (!SLUG_PATTERN.test(slug)) {
        sendJson(res, 400, { error: "Invalid project slug" });
        return true;
      }

      const rootPath = path.join(parentDir, slug);
      await fsp.mkdir(rootPath, { recursive: true });

      const clonedRepos = [];
      const warnings = [];
      for (const item of reposInput) {
        const repo = String(item?.repo || "").trim();
        const branch = String(item?.branch || "").trim();
        if (!REPO_PATTERN.test(repo)) {
          warnings.push(`Skipped invalid repo "${repo}"`);
          continue;
        }
        if (branch && !BRANCH_PATTERN.test(branch)) {
          warnings.push(`Skipped invalid branch "${branch}" for ${repo}`);
          continue;
        }
        const dirName = repo.split("/")[1];
        const targetDir = path.join(rootPath, dirName);
        if (!fs.existsSync(targetDir)) {
          // Use git clone with gh credential helper so forks don't spend 40-60s fetching the entire upstream remote
          const cloneArgs = [
            "-c",
            "credential.helper=",
            "-c",
            "credential.helper=!gh auth git-credential",
            "clone",
          ];
          if (branch) cloneArgs.push("--branch", branch);
          cloneArgs.push(`https://github.com/${repo}.git`, targetDir);
          await runCmd("git", cloneArgs, { timeoutMs: 180_000 });
        }
        clonedRepos.push({
          repo,
          dirName,
          ...(branch ? { branch } : {}),
        });
      }

      const memoryFile = path.join(rootPath, "MEMORY.md");
      if (!fs.existsSync(memoryFile)) {
        const lines = [
          `# ${name}`,
          "",
          ...(goal ? ["## Goal", goal, ""] : []),
          "## Notes",
          `- Created ${new Date().toISOString().slice(0, 10)} in \`${rootPath}\``,
          "",
        ];
        await fsp.writeFile(memoryFile, lines.join("\n"), "utf8");
      }

      sendJson(res, 200, { ok: true, rootPath, repos: clonedRepos, warnings });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Provision failed" });
    }
    return true;
  }

  // 6. Projects FS: git status of all repos in project
  if (pathname === "/api/projects-fs/status" && req.method === "GET") {
    const rootPath = path.resolve(url.searchParams.get("rootPath") || "");
    if (!rootPath || !isAllowedPath(rootPath)) {
      sendJson(res, 403, { error: "Invalid project rootPath" });
      return true;
    }
    const repos = await listGitReposInRoot(rootPath);
    sendJson(res, 200, { repos });
    return true;
  }

  // 7. Projects FS: add & clone another repo into existing project
  if (pathname === "/api/projects-fs/add-repo" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const rootPath = path.resolve(String(body.rootPath || ""));
      const repo = String(body.repo || "").trim();
      const branch = String(body.branch || "").trim();
      if (!isAllowedPath(rootPath)) {
        sendJson(res, 403, { error: "Invalid project rootPath" });
        return true;
      }
      if (!REPO_PATTERN.test(repo)) {
        sendJson(res, 400, { error: "Repo must be in owner/repo format" });
        return true;
      }
      if (branch && !BRANCH_PATTERN.test(branch)) {
        sendJson(res, 400, { error: "Invalid branch name" });
        return true;
      }
      await fsp.mkdir(rootPath, { recursive: true });
      const dirName = repo.split("/")[1];
      const targetDir = path.join(rootPath, dirName);
      if (!fs.existsSync(targetDir)) {
        const cloneArgs = [
          "-c",
          "credential.helper=",
          "-c",
          "credential.helper=!gh auth git-credential",
          "clone",
        ];
        if (branch) cloneArgs.push("--branch", branch);
        cloneArgs.push(`https://github.com/${repo}.git`, targetDir);
        await runCmd("git", cloneArgs, { timeoutMs: 180_000 });
      }
      sendJson(res, 200, {
        ok: true,
        repo: { repo, dirName, ...(branch ? { branch } : {}) },
      });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Clone failed" });
    }
    return true;
  }

  // 8. Projects FS: fetch all repos in project
  if (pathname === "/api/projects-fs/fetch-all" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const rootPath = path.resolve(String(body.rootPath || ""));
      if (!isAllowedPath(rootPath)) {
        sendJson(res, 403, { error: "Invalid project rootPath" });
        return true;
      }
      const repos = await listGitReposInRoot(rootPath);
      const results = [];
      for (const r of repos) {
        try {
          await runCmd("git", ["-C", r.path, "fetch", "--all", "--prune"]);
          results.push({ dirName: r.dirName, ok: true, message: "fetched" });
        } catch (err) {
          results.push({
            dirName: r.dirName,
            ok: false,
            message: err instanceof Error ? err.message : "fetch failed",
          });
        }
      }
      sendJson(res, 200, { ok: true, results });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Fetch all failed" });
    }
    return true;
  }

  // 9. Projects FS: MEMORY.md read / write / quick append
  if (pathname === "/api/projects-fs/memory") {
    if (req.method === "GET") {
      const rootPath = path.resolve(url.searchParams.get("rootPath") || "");
      if (!rootPath || !isAllowedPath(rootPath)) {
        sendJson(res, 403, { error: "Invalid project rootPath" });
        return true;
      }
      const file = path.join(rootPath, "MEMORY.md");
      const content = await fsp.readFile(file, "utf8").catch(() => "");
      sendJson(res, 200, { content });
      return true;
    }
    if (req.method === "PUT") {
      try {
        const body = await readJsonBody(req);
        const rootPath = path.resolve(String(body.rootPath || ""));
        if (!isAllowedPath(rootPath)) {
          sendJson(res, 403, { error: "Invalid project rootPath" });
          return true;
        }
        await fsp.mkdir(rootPath, { recursive: true });
        await fsp.writeFile(path.join(rootPath, "MEMORY.md"), String(body.content ?? ""), "utf8");
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : "Write failed" });
      }
      return true;
    }
  }

  if (pathname === "/api/projects-fs/memory/append" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const rootPath = path.resolve(String(body.rootPath || ""));
      const note = String(body.note || "").trim();
      if (!isAllowedPath(rootPath)) {
        sendJson(res, 403, { error: "Invalid project rootPath" });
        return true;
      }
      if (!note) {
        sendJson(res, 400, { error: "Empty note" });
        return true;
      }
      await fsp.mkdir(rootPath, { recursive: true });
      const file = path.join(rootPath, "MEMORY.md");
      const existing = await fsp.readFile(file, "utf8").catch(() => "# Project Memory\n\n## Notes\n");
      const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
      const sep = existing.endsWith("\n") ? "" : "\n";
      const next = `${existing}${sep}- [${stamp}] ${note}\n`;
      await fsp.writeFile(file, next, "utf8");
      sendJson(res, 200, { ok: true, content: next });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Append failed" });
    }
    return true;
  }

  // 10. Local t3-sentinel bridge
  if (pathname === "/api/sentinel/status" && req.method === "GET") {
    try {
      const r = await callSentinel("GET", "/api/status");
      if (!r.ok) {
        sendJson(res, 200, {
          reachable: false,
          error: `Sentinel returned ${r.status}`,
          controlUrl: SENTINEL_CONTROL_URL,
        });
        return true;
      }
      const d = r.data || {};
      const sandboxes = Array.isArray(d.hub?.sandboxes) ? d.hub.sandboxes : [];
      const activeSandboxes = sandboxes.filter(
        (s) => s.phase === "running" || s.phase === "spawning",
      ).length;
      sendJson(res, 200, {
        reachable: true,
        hubLabel: d.hub?.label || "InstaBox Ambassador",
        defaultSize: d.config?.defaultSize || "2cpu-4gb",
        activeSandboxes,
        maxSandboxes: d.config?.maxSandboxes || 12,
        projects: d.projects || {},
        controlUrl: SENTINEL_CONTROL_URL,
      });
    } catch (err) {
      sendJson(res, 200, {
        reachable: false,
        error: err instanceof Error ? err.message : "Sentinel unreachable",
        controlUrl: SENTINEL_CONTROL_URL,
      });
    }
    return true;
  }

  if (pathname === "/api/sentinel/projects" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || "").trim();
      const repo = String(body.repo || "").trim();
      const size = String(body.size || "2cpu-4gb").trim();
      if (!name || !REPO_PATTERN.test(repo)) {
        sendJson(res, 400, { error: "Invalid name or owner/repo" });
        return true;
      }
      const r = await callSentinel("POST", "/api/projects", {
        name,
        repo,
        size,
        bake: false,
      });
      sendJson(res, r.ok ? 200 : r.status, r.data || { ok: r.ok, name });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "Sentinel call failed" });
    }
    return true;
  }

  if (pathname === "/api/sentinel/thread-size" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const threadId = String(body.threadId || "").trim();
      const size = String(body.size || "2cpu-4gb").trim();
      if (!threadId) {
        sendJson(res, 400, { error: "threadId is required" });
        return true;
      }
      const r = await callSentinel("POST", "/api/thread-size", { threadId, size });
      sendJson(res, r.ok ? 200 : r.status, r.data || { ok: r.ok, threadId, size });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : "Sentinel call failed" });
    }
    return true;
  }

  // 11. Bifrost models sync trigger
  if (pathname === "/api/bifrost/sync" && req.method === "POST") {
    try {
      const { stdout } = await runCmd(BIFROST_SYNC_BIN, [], { timeoutMs: 60_000 });
      sendJson(res, 200, { ok: true, output: stdout || "synced" });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Bifrost sync failed" });
    }
    return true;
  }

  return false;
}

function shouldProxyToT3(pathname) {
  return (
    pathname === "/ws" ||
    pathname.startsWith("/ws/") ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/oauth/") ||
    pathname === "/mcp" ||
    pathname.startsWith("/mcp/") ||
    pathname.startsWith("/rpc") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/attachments/") ||
    pathname.startsWith("/assets-proxy/") ||
    pathname === "/health" ||
    pathname.startsWith("/.well-known/")
  );
}

function proxyHttpToT3(req, res) {
  const incomingHost = req.headers.host;
  const headers = { ...req.headers };
  if (incomingHost && !headers["x-forwarded-host"]) {
    headers["x-forwarded-host"] = incomingHost;
  }
  const upstreamReq = http.request(
    {
      hostname: UPSTREAM_HOST,
      port: UPSTREAM_PORT,
      path: req.url,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      const code = upstreamRes.statusCode || 502;
      if (code >= 400) {
        console.warn(`[silver-falcon-ui] T3 ${req.method} ${req.url} -> ${code}`);
      }
      res.writeHead(code, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstreamReq.on("error", (err) => {
    console.error(`[silver-falcon-ui] HTTP proxy error ${req.method} ${req.url}: ${err.message}`);
    if (!res.headersSent) {
      sendJson(res, 502, { error: `T3 backend unreachable: ${err.message}` });
    }
  });
  req.pipe(upstreamReq);
}

async function serveStatic(req, res, pathname) {
  // Customize PWA manifest name/short_name so Android WebAPK install shows "T3 Code SF"
  if (pathname === "/manifest.webmanifest") {
    const manifestPath = path.join(DIST_DIR, "manifest.webmanifest");
    const raw = await fsp.readFile(manifestPath, "utf8").catch(() => null);
    if (raw) {
      let body = raw;
      try {
        const parsed = JSON.parse(raw);
        parsed.name = "T3 Code (Silver Falcon)";
        parsed.short_name = "T3 Code SF";
        body = JSON.stringify(parsed, null, 2);
      } catch {
        // fallback to raw manifest
      }
      res.writeHead(200, {
        "Content-Type": "application/manifest+json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store, no-cache, must-revalidate",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      res.end(body);
      return;
    }
  }

  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  let target = path.resolve(DIST_DIR, `.${cleanPath}`);
  if (!target.startsWith(path.resolve(DIST_DIR))) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  let stat = await fsp.stat(target).catch(() => null);
  if (!stat || !stat.isFile()) {
    // SPA fallback for client-side routes (unless looking for an asset file with extension)
    if (path.extname(cleanPath) && !cleanPath.endsWith(".html")) {
      console.warn(`[silver-falcon-ui] Static 404 ${cleanPath}`);
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    target = path.join(DIST_DIR, "index.html");
    stat = await fsp.stat(target).catch(() => null);
    if (!stat) {
      res.writeHead(503);
      res.end("Frontend bundle not built yet");
      return;
    }
  }

  const ext = path.extname(target).toLowerCase();
  const isImmutable = cleanPath.startsWith("/assets/");
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": isImmutable
      ? "public, max-age=31536000, immutable"
      : "no-store, no-cache, must-revalidate",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    if (await handleCustomApi(req, res, url)) return;
    if (shouldProxyToT3(url.pathname)) {
      proxyHttpToT3(req, res);
      return;
    }
    await serveStatic(req, res, url.pathname);
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal error" });
    }
  }
});

// Transparent WebSocket upgrade tunneling to local T3 Code server (:3773)
// Preserves Host + X-Forwarded-Host so T3's same-origin cookie/CSRF checks pass behind Cloudflare Tunnel.
server.on("upgrade", (req, socket, head) => {
  const upstream = net.connect(UPSTREAM_PORT, UPSTREAM_HOST, () => {
    const headerLines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    let hasXForwardedHost = false;
    let hostVal = "";
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = req.rawHeaders[i + 1];
      const lower = k.toLowerCase();
      if (lower === "host") hostVal = v;
      if (lower === "x-forwarded-host") hasXForwardedHost = true;
      headerLines.push(`${k}: ${v}`);
    }
    if (hostVal && !hasXForwardedHost) {
      headerLines.push(`X-Forwarded-Host: ${hostVal}`);
    }
    upstream.write(`${headerLines.join("\r\n")}\r\n\r\n`);
    if (head && head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", (err) => {
    console.error(`[silver-falcon-ui] WS upgrade error ${req.url}: ${err.message}`);
    socket.destroy();
  });
  socket.on("error", () => upstream.destroy());
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(
    `[silver-falcon-ui] listening on http://${LISTEN_HOST}:${LISTEN_PORT} -> T3 http://${UPSTREAM_HOST}:${UPSTREAM_PORT} (dist: ${DIST_DIR}, projects: ${DEFAULT_PROJECTS_ROOT})`,
  );
});
