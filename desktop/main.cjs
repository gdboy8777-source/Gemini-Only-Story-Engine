"use strict";
/**
 * GeminiStoryStudio — native Windows desktop shell.
 *
 * Responsibilities:
 *  - boot an embedded PostgreSQL in the per-user data directory (auto-managed);
 *  - start the bundled GeminiStoryStudio server (Next.js standalone) on a free
 *    loopback port with a private, bundled Node.js runtime;
 *  - open the studio directly in a native window (no browser, no manual URL);
 *  - store the Gemini API key with Windows DPAPI (Electron safeStorage →
 *    CryptProtectData, current user) so it survives upgrades and reinstalls;
 *  - expose key management to the studio UI over a context-isolated bridge;
 *  - support `--smoke-test` for CI verification of the built installer.
 *
 * Data layout (per user, preserved across upgrades and uninstall):
 *   %LOCALAPPDATA%\GeminiStoryStudio\
 *     pgdata\            embedded PostgreSQL cluster (projects, voices, jobs…)
 *     storage\           generated audio and exports
 *     secrets\api-key.enc  DPAPI-encrypted Gemini API key
 *
 * Failure handling: PostgreSQL refuses administrative tokens and needs a clean
 * data directory. The shell (1) refuses to run elevated — it relaunches itself
 * as a normal user via a least-privilege scheduled task, (2) clears stale
 * postmaster.pid files from interrupted sessions, (3) reports every failure
 * with the actual PostgreSQL output and a log file path.
 */

const { app, BrowserWindow, dialog, ipcMain, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const net = require("node:net");
const http = require("node:http");
const { spawn, spawnSync } = require("node:child_process");

const PRODUCT = "GeminiStoryStudio";
const isSmoke = process.argv.includes("--smoke-test");
const isRelaunch = process.argv.includes("--relaunched-unelevated");
const isCompatFixed = process.argv.includes("--compat-fixed");

const DATA_ROOT =
  process.env.GSS_DATA_DIR ||
  path.join(process.env.LOCALAPPDATA || app.getPath("userData"), PRODUCT);
const PG_DATA = path.join(DATA_ROOT, "pgdata");
const STORAGE_DIR = path.join(DATA_ROOT, "storage");
const SECRETS_DIR = path.join(DATA_ROOT, "secrets");
const KEY_FILE = path.join(SECRETS_DIR, "api-key.enc");
const RESULT_FILE = path.join(DATA_ROOT, "smoke-result.json");

const SERVER_ENTRY = path.join(__dirname, "server", "server.js");
const NODE_EXE = path.join(__dirname, "runtime", "node.exe");
const DB_NAME = "story_engine";

app.setName(PRODUCT);
app.setAppUserModelId("com.gdboy8777.geministorystudio");
if (isSmoke) app.disableHardwareAcceleration();

/* Single instance: a second launch focuses the first window instead of
 * fighting over the database. Relaunch/smoke processes bypass the lock. */
const hasLock = isSmoke || isRelaunch ? true : app.requestSingleInstanceLock();

let pg = null;
let pgPort = 0;
let serverProc = null;
let appPort = 0;
let apiKey = "";
let mainWindow = null;
let shuttingDown = false;

/* ------------------------------------------------------------------ utils */

// The exe directory is a guaranteed-writable diagnostic location, independent
// of the environment the process was launched with.
const EXE_DIR = path.dirname(process.execPath);
const RESULT_FALLBACK = path.join(EXE_DIR, "smoke-result.json");
const LOG_FILE = path.join(EXE_DIR, "startup-log.txt");

function log(...args) {
  const line = `[gemini-story-studio] ${args.join(" ")}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* best effort */
  }
}

function writeSmokeResult(obj) {
  for (const file of [RESULT_FILE, RESULT_FALLBACK]) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(obj, null, 2));
    } catch {
      /* best effort */
    }
  }
}

function tail(text, max = 1200) {
  const t = String(text || "");
  return t.length > max ? t.slice(-max) : t;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function httpJson(url, { method = "GET", body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { "Content-Type": "application/json" } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch {
          /* non-JSON */
        }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await httpJson(`http://127.0.0.1:${port}/api/health`);
      if (res.status === 200) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/* ------------------------------------------------------------- elevation */

function isProcessElevated() {
  try {
    const r = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
      ],
      { encoding: "utf8", timeout: 15_000, windowsHide: true },
    );
    return /true/i.test(String(r.stdout || ""));
  } catch {
    return false; // cannot tell — assume normal
  }
}

function safeLogSize() {
  try {
    return fs.statSync(LOG_FILE).size;
  } catch {
    return 0;
  }
}

/** Windows sometimes pins "Run this program as an administrator" onto an exe
 *  (Program Compatibility Assistant). PostgreSQL cannot run as Administrator,
 *  so clear the flag for OUR exe and relaunch once. */
function clearRunAsAdminCompatFlag() {
  try {
    const key = "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers";
    const q = spawnSync("reg", ["query", key, "/v", process.execPath], { encoding: "utf8", timeout: 10_000, windowsHide: true });
    if (q.status !== 0 || !/RUNASADMIN/i.test(String(q.stdout || ""))) return false;
    spawnSync("reg", ["delete", key, "/v", process.execPath, "/f"], { encoding: "utf8", timeout: 10_000, windowsHide: true });
    log("cleared forced-administrator compatibility flag for", process.execPath);
    return true;
  } catch (e) {
    log("compat flag check failed:", String((e && e.message) || e));
    return false;
  }
}

/**
 * Relaunch this app as a normal (non-elevated) user. PostgreSQL refuses
 * administrative tokens. Primary mechanism: runas SAFER Basic User (verified
 * on CI). Fallback: least-privilege scheduled task. If neither produces a
 * running instance, the user gets explicit instructions instead of silence.
 */
function relaunchUnelevated(extraFlags = "") {
  const command = `"${process.execPath}" --relaunched-unelevated${isCompatFixed ? " --compat-fixed" : ""}${extraFlags}${isSmoke ? " --smoke-test" : ""}`;
  log("RELAPUNCH: launching a non-elevated instance:", command);
  const before = safeLogSize();
  try {
    const child = spawn("runas", ["/trustlevel:0x20000", command], { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", (e) => log("runas dispatch error:", String(e.message || e)));
    child.unref();
    log("runas dispatch attempted");
  } catch (e) {
    log("runas dispatch failed:", String((e && e.message) || e));
  }

  const giveUp = () => {
    dialog.showErrorBox(
      PRODUCT,
      "Windows is forcing GeminiStoryStudio to run as Administrator, but its " +
        "database cannot run as Administrator.\n\n" +
        "Fix:\n" +
        "1. Right-click GeminiStoryStudio.exe → Properties → Compatibility.\n" +
        "2. Uncheck \"Run this program as an administrator\".\n" +
        "3. Start the app normally (double-click).\n\n" +
        "Also allow the app in Windows Security / antivirus if it is blocked.\n" +
        "Log: " + LOG_FILE,
    );
    app.exit(1);
  };

  setTimeout(() => {
    if (safeLogSize() > before) {
      log("relaunched instance is up");
      app.exit(0);
      return;
    }
    log("no sign of a relaunched instance — trying schtasks fallback");
    try {
      const create = spawnSync(
        "schtasks",
        ["/create", "/tn", "GeminiStoryStudio-deelevate", "/tr", command, "/sc", "once", "/st", "00:00", "/rl", "limited", "/f"],
        { encoding: "utf8", timeout: 15_000, windowsHide: true },
      );
      if (create.status === 0) {
        spawnSync("schtasks", ["/run", "/tn", "GeminiStoryStudio-deelevate"], { encoding: "utf8", timeout: 15_000, windowsHide: true });
      }
    } catch (e) {
      log("schtasks fallback failed:", String((e && e.message) || e));
    }
    setTimeout(() => {
      if (safeLogSize() > before) {
        log("relaunched instance is up (schtasks)");
        app.exit(0);
      } else {
        log("relaunch produced no instance");
        if (isSmoke) {
          writeSmokeResult({ ok: false, error: "de-elevation relaunch produced no instance" });
        }
        giveUp();
      }
    }, 10_000);
  }, 10_000);
}

/* ------------------------------------------------------------- API key I/O */

function loadApiKey() {
  try {
    if (fs.existsSync(KEY_FILE) && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(fs.readFileSync(KEY_FILE));
    }
  } catch (e) {
    log("failed to decrypt stored API key:", e.message);
  }
  return "";
}

function persistApiKey(key) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows DPAPI is not available in this session.");
  }
  fs.mkdirSync(SECRETS_DIR, { recursive: true });
  const buf = safeStorage.encryptString(key);
  const tmp = KEY_FILE + ".tmp";
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, KEY_FILE);
}

/* ------------------------------------------------------- backend lifecycle */

let postgresOutput = "";

function isPostgresAdminRefusal() {
  return /administrative permission/i.test(postgresOutput);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function renameWithRetry(from, to) {
  let lastErr = null;
  for (let i = 0; i < 20; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      lastErr = e;
      sleepSync(250); // antivirus may briefly hold files
    }
  }
  throw lastErr;
}

/** 'valid' = complete cluster (pg_control present), 'empty' = nothing yet,
 *  'debris' = interrupted initialisation — not a database, safe to move aside. */
function clusterState() {
  try {
    const entries = fs.readdirSync(PG_DATA);
    if (entries.length === 0) return "empty";
    return fs.existsSync(path.join(PG_DATA, "global", "pg_control")) ? "valid" : "debris";
  } catch {
    return "empty";
  }
}

/**
 * Kill leftover postgres/postmaster processes that belong to THIS install.
 *
 * A force-closed or crashed session can leave postgres.exe worker processes
 * alive; they keep the data directory's shared memory block locked, so the
 * next launch fails with "pre-existing shared memory block is still in use".
 * We only kill processes whose command line points at our data directory or
 * our bundled runtime — a system-wide PostgreSQL installation is never touched.
 */
function killOurPostgresProcesses() {
  if (process.platform !== "win32") return;
  const targets = [PG_DATA, __dirname]
    .map((t) => String(t || "").trim())
    .filter(Boolean)
    .map((t) => "'" + t.replace(/'/g, "''") + "'");
  if (targets.length === 0) return;
  const script =
    `$targets = @(${targets.join(",")}); ` +
    `$procs = Get-CimInstance Win32_Process | Where-Object { ` +
    `$_.Name -match '^(postgres|postmaster)' -and ` +
    `($cl = [string]$_.CommandLine) -and ` +
    `($targets | Where-Object { $cl.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 }) }; ` +
    `foreach ($p in $procs) { Write-Output ("killing " + $p.ProcessId + " " + $p.Name); taskkill /PID $p.ProcessId /F | Out-Null }; ` +
    `if (-not $procs) { Write-Output "no leftover database processes" }`;
  try {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      timeout: 20_000,
      windowsHide: true,
    });
    const out = String((r.stdout || "") + (r.stderr || "")).trim();
    if (out) log("leftover-process cleanup:", out.replace(/\s*\n\s*/g, " | "));
  } catch (e) {
    log("leftover-process cleanup failed:", String((e && e.message) || e));
  }
}

function clearStalePidFile() {
  const pidFile = path.join(PG_DATA, "postmaster.pid");
  if (!fs.existsSync(pidFile)) return;
  const pid = parseInt(fs.readFileSync(pidFile, "utf8").split(/\r?\n/)[0], 10);
  let aliveAsPostgres = false;
  if (Number.isFinite(pid) && pid > 0) {
    try {
      const r = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/NH", "/FO", "CSV"], { encoding: "utf8", timeout: 10_000, windowsHide: true });
      const out = String(r.stdout || "");
      aliveAsPostgres = /"[^"]*postgres[^"]*"/i.test(out) || /"postmaster"/i.test(out);
    } catch {
      aliveAsPostgres = true; // cannot tell — keep the file (safe side)
    }
  }
  if (aliveAsPostgres) {
    throw new Error(
      `A PostgreSQL instance (pid ${pid}) is already using ${PG_DATA}. ` +
        `Close any other GeminiStoryStudio windows and try again.`,
    );
  }
  log("removing stale postmaster.pid (pid", pid, "is not a running database process)");
  fs.unlinkSync(pidFile);
}

async function startDatabase() {
  // The package is __esModule with a default export — unwrap it for both
  // require() and import() shapes.
  const epModule = require("embedded-postgres");
  const EmbeddedPostgres = epModule.default ?? epModule;

  // Repair an interrupted first-time initialisation: a non-empty directory
  // without global/pg_control is NOT a database — starting against it fails
  // forever. Move it aside (kept as a backup, never deleted) and start fresh.
  const state = clusterState();
  if (state === "debris") {
    const backup = path.join(DATA_ROOT, `pgdata.broken-${Date.now()}`);
    log("database directory holds no complete cluster (interrupted initialisation?) — moving it to", backup);
    renameWithRetry(PG_DATA, backup);
    log("debris moved aside; starting a fresh cluster");
  }

  fs.mkdirSync(PG_DATA, { recursive: true });
  killOurPostgresProcesses();
  clearStalePidFile();
  pgPort = await getFreePort();
  pg = new EmbeddedPostgres({
    databaseDir: PG_DATA,
    user: "postgres",
    password: "postgres",
    port: pgPort,
    persistent: true,
    // Force a UTF-8 cluster — the default locale encoding (e.g. WIN1252)
    // breaks Bengali script data.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: (msg) => {
      const text = String(msg).trim();
      if (text) {
        postgresOutput += text + "\n";
        log("postgres:", text);
      }
    },
    onError: (err) => log("postgres error:", String((err && err.message) || err)),
  });
  if (state === "valid") {
    log("reusing existing database cluster");
  } else {
    try {
      await pg.initialise();
      log("database cluster initialised");
    } catch (e) {
      const msg = String((e && e.message) || e);
      const nowValid = clusterState() === "valid";
      if (/already been initialized|already initialized/i.test(msg) || (/exists but is not empty/i.test(msg) && nowValid)) {
        log("reusing existing database cluster");
      } else if (/exists but is not empty/i.test(msg) && !nowValid) {
        throw new Error(
          `The database directory ${PG_DATA} is not a complete database and could not be repaired automatically. ` +
            `Close all GeminiStoryStudio windows, rename that folder (e.g. to pgdata.old) and start the app again.`,
        );
      } else if (/administrative permission|not permitted/i.test(msg) && process.platform === "win32" && !isRelaunch) {
        relaunchUnelevated();
        return false;
      } else {
        throw e;
      }
    }
  }
  log("starting postgres on port", pgPort);
  let started = false;
  try {
    await pg.start();
    started = true;
  } catch (e) {
    const firstMsg = String((e && e.message) || e);
    // "pre-existing shared memory block is still in use" = a leftover server
    // process still holds the data directory. Clean up and retry once.
    if (/shared memory|already in use/i.test(postgresOutput + "\n" + firstMsg)) {
      log("postgres start hit a leftover shared-memory block — killing old database processes and retrying once");
      killOurPostgresProcesses();
      try {
        clearStalePidFile();
      } catch {
        /* pid file is advisory here */
      }
      await new Promise((r) => setTimeout(r, 2000));
      try {
        await pg.start();
        started = true;
        log("postgres started after cleanup retry");
      } catch {
        /* fall through to the shared error path below */
      }
    }
  }
  if (!started) {
    const exitCode = pg && pg.process ? pg.process.exitCode : null;
    const signalCode = pg && pg.process ? pg.process.signalCode : null;
    log("postgres exited: code =", exitCode, "| signal =", signalCode);
    // PostgreSQL refuses administrative tokens. Relaunch as a normal user.
    if (isPostgresAdminRefusal() && process.platform === "win32" && !isRelaunch) {
      relaunchUnelevated();
      return false;
    }
    throw new Error(
      `PostgreSQL could not start (exit code ${exitCode}, signal ${signalCode}).\n\n` +
        `PostgreSQL output:\n${tail(postgresOutput) || "(no output captured)"}`,
    );
  }
  log("postgres started");
  try {
    await pg.createDatabase(DB_NAME);
    log("database created:", DB_NAME);
  } catch {
    log("database already exists:", DB_NAME);
  }
  return true;
}

function startServer() {
  return new Promise((resolve, reject) => {
    serverProc = spawn(NODE_EXE, [SERVER_ENTRY], {
      cwd: path.dirname(SERVER_ENTRY),
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(appPort),
        HOSTNAME: "127.0.0.1",
        DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${pgPort}/${DB_NAME}`,
        STORY_STORAGE_DIR: STORAGE_DIR,
        GEMINI_API_KEY: apiKey,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    serverProc.stdout.on("data", (d) => log("server:", String(d).trim()));
    serverProc.stderr.on("data", (d) => log("server(err):", String(d).trim()));
    serverProc.on("error", reject);
    serverProc.on("exit", (code) => {
      if (!shuttingDown) {
        log("server exited unexpectedly with code", code);
      }
    });
    resolve();
  });
}

async function restartServer() {
  if (serverProc && !shuttingDown) {
    await new Promise((resolve) => {
      serverProc.once("exit", resolve);
      serverProc.kill();
      setTimeout(resolve, 3000);
    });
  }
  await startServer();
  await waitForHealth(appPort, 60_000);
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    if (serverProc) serverProc.kill();
  } catch {
    /* ignore */
  }
  try {
    if (pg) await pg.stop();
  } catch {
    /* ignore */
  }
  // Belt and braces: never leave a database process holding the data directory.
  try {
    killOurPostgresProcesses();
  } catch {
    /* ignore */
  }
}

/* ---------------------------------------------------------------- windows */

function createSplash() {
  const splash = new BrowserWindow({
    width: 420,
    height: 170,
    frame: false,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    title: PRODUCT,
    webPreferences: { contextIsolation: true },
  });
  splash.loadURL(
    "data:text/html;charset=utf-8," +
      encodeURIComponent(
        "<html><body style=\"background:#0f172a;color:#e2e8f0;font-family:'Segoe UI',sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\">" +
          "<div style=\"text-align:center\"><div style=\"font-size:20px;font-weight:600\">GeminiStoryStudio</div>" +
          "<div style=\"opacity:.75;margin-top:10px;font-size:13px\">Starting the studio and its database…<br>First run can take up to a minute.</div></div></body></html>",
      ),
  );
  return splash;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 950,
    minWidth: 1100,
    minHeight: 680,
    autoHideMenuBar: true,
    backgroundColor: "#020617",
    show: !isSmoke,
    title: PRODUCT,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.loadURL(`http://127.0.0.1:${appPort}`);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  return mainWindow;
}

/* -------------------------------------------------------------------- IPC */

ipcMain.handle("desktop:keyStatus", () => ({
  hasKey: Boolean(apiKey),
  encryptionAvailable: safeStorage.isEncryptionAvailable(),
  storage: "Windows DPAPI (CryptProtectData — current Windows user)",
}));

ipcMain.handle("desktop:saveKey", async (_event, key) => {
  if (typeof key !== "string" || !key.trim() || key.length > 4096) {
    return { ok: false, error: "Please paste a valid Gemini API key." };
  }
  try {
    persistApiKey(key.trim());
    apiKey = key.trim();
    await restartServer();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

ipcMain.handle("desktop:clearKey", async () => {
  try {
    fs.unlinkSync(KEY_FILE);
  } catch {
    /* already gone */
  }
  apiKey = "";
  await restartServer();
  return { ok: true };
});

/* ------------------------------------------------------------------- boot */

async function boot() {
  log("boot: dataRoot =", DATA_ROOT, "| LOCALAPPDATA =", process.env.LOCALAPPDATA || "(unset)", "| exeDir =", EXE_DIR);
  log("boot: argv =", JSON.stringify(process.argv));

  // Refuse to run elevated: PostgreSQL rejects administrative tokens, and
  // running as Administrator breaks per-user file permissions. Relaunch as
  // a normal user before touching the database.
  if (process.platform === "win32" && isProcessElevated()) {
    if (!isRelaunch) {
      log("boot: running with an elevated token — de-elevating before start");
      relaunchUnelevated();
      return false;
    }
    // The relaunched instance is STILL elevated: Windows is forcing it
    // (usually a compatibility "Run as administrator" flag on the exe).
    const hadFlag = clearRunAsAdminCompatFlag();
    log("boot: still elevated after relaunch; forced-admin compat flag:", hadFlag ? "cleared" : "not found");
    if (hadFlag && !isCompatFixed) {
      relaunchUnelevated(" --compat-fixed");
      return false;
    }
    throw new Error(
      "Windows is forcing GeminiStoryStudio to run as Administrator, but its database " +
        "cannot run as Administrator.\n\n" +
        "Fix: right-click GeminiStoryStudio.exe → Properties → Compatibility → " +
        "uncheck \"Run this program as an administrator\" → then start it normally.",
    );
  }

  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.mkdirSync(STORAGE_DIR, { recursive: true });

  apiKey = loadApiKey();
  log("api key loaded:", apiKey ? "yes" : "no");
  appPort = await getFreePort();
  log("app port:", appPort);
  const dbStarted = await startDatabase();
  if (dbStarted === false) {
    log("relaunching unelevated — parent exiting");
    return false;
  }
  log("database ready");
  await startServer();
  log("server process spawned");
  const healthy = await waitForHealth(appPort);
  if (!healthy) throw new Error(`Studio server failed to start on port ${appPort}. See ${LOG_FILE}`);
  log("server healthy");
  return true;
}

async function runSmokeTest() {
  const checks = [];
  try {
    // 1) DPAPI round-trip (requirement 7).
    const probe = "smoke-key-12345";
    if (!safeStorage.isEncryptionAvailable()) throw new Error("DPAPI (safeStorage) unavailable");
    const enc = safeStorage.encryptString(probe);
    if (safeStorage.decryptString(enc) !== probe) throw new Error("DPAPI round-trip mismatch");
    checks.push("dpapi-roundtrip");

    // 2) Persist + reload a real key file through the production code path,
    //    then restart the backend exactly like the desktop:saveKey IPC does.
    persistApiKey(probe);
    if (loadApiKey() !== probe) throw new Error("stored key did not round-trip");
    apiKey = loadApiKey();
    await restartServer();
    checks.push("dpapi-file-persist");

    // 3) Backend health.
    const health = await httpJson(`http://127.0.0.1:${appPort}/api/health`);
    if (health.status !== 200) throw new Error(`health returned ${health.status}`);
    checks.push("server-health");

    // 4) The complete upgraded engine: create a project from a Bengali sample.
    const created = await httpJson(`http://127.0.0.1:${appPort}/api/stories`, {
      method: "POST",
      body: {
        title: "Installer smoke test",
        script:
          "সেদিন বিকেলে গ্রামের আকাশটা অন্ধকার হয়ে এসেছিল।\n" +
          "Rahim (curious, whispering): করিম, তুমি এখানে কী করছ?\n" +
          "Karim: আমি তোমার জন্য অপেক্ষা করছিলাম।\n" +
          "Salam (nervous): আমাকেও ডাকোনি কেন?\n" +
          "Rahim (angry): তুমি আমাকে আগে বলোনি কেন?\n" +
          "Fatema (shouting): চুপ করো সবাই!\n" +
          "Karim (laughing while speaking): হাহাহা! তুমি এত ভয়ে পেয়ে গেলে?\n" +
          "Narrator: এইভাবে সেদিনের বিকেলটা কেটে গেল।",
      },
    });
    if ((created.status !== 200 && created.status !== 201) || !created.json || !created.json.id) {
      throw new Error(`create project failed: ${created.status}`);
    }
    if (!(created.json.dialogues >= 7)) throw new Error("parser produced too few dialogues");
    checks.push("create-project");

    // 4b) EVERY speaker must become a character with a voice (never silently
    //     dropped), and reel planning must cover every speaking character.
    const storyId = created.json.id;
    const state = await httpJson(`http://127.0.0.1:${appPort}/api/stories/${storyId}`);
    const chars = (state.json && state.json.characters) || [];
    if (chars.length < 5) throw new Error(`only ${chars.length} characters extracted from a 5-speaker script`);
    const voiceless = chars.filter((c) => !c.voiceId);
    if (voiceless.length > 0) {
      throw new Error(`characters without any voice: ${voiceless.map((c) => c.name).join(", ")}`);
    }
    checks.push("multi-character-voices");
    const planned = await httpJson(`http://127.0.0.1:${appPort}/api/stories/${storyId}/reels`, { method: "POST" });
    const reelCount = ((planned.json && planned.json.reels) || []).length;
    if (reelCount < 5) throw new Error(`only ${reelCount} character reels planned for 5 speaking characters`);
    checks.push("all-character-reels");

    // 5) Settings + voice profile state reachable (studio backend surface).
    const settings = await httpJson(`http://127.0.0.1:${appPort}/api/settings`);
    if (settings.status !== 200 || !settings.json || !settings.json.api) {
      throw new Error("settings endpoint failed");
    }
    if (!settings.json.api.keyConfigured) throw new Error("DPAPI key did not reach the server");
    checks.push("settings-key-visible");

    // 6) Native window loads the studio directly (no browser).
    const win = createWindow();
    await win.loadURL(`http://127.0.0.1:${appPort}`);
    const title = await win.webContents.executeJavaScript("document.title");
    if (!/gemini|story/i.test(String(title))) throw new Error(`unexpected window title: ${title}`);
    const marker = await win.webContents.executeJavaScript("document.body.innerText.length > 200");
    if (!marker) throw new Error("studio UI did not render");
    checks.push("window-loaded");

    writeSmokeResult({ ok: true, checks, port: appPort, dataRoot: DATA_ROOT, serverEntry: SERVER_ENTRY });
    log("SMOKE_OK", checks.join(","));
    await shutdown();
    app.exit(0);
  } catch (e) {
    writeSmokeResult({ ok: false, error: String((e && e.message) || e), checks, dataRoot: DATA_ROOT });
    log("SMOKE_FAIL", String((e && e.message) || e));
    await shutdown();
    app.exit(1);
  }
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  if (!hasLock) {
    log("another instance is already running — exiting");
    app.quit();
    return;
  }
  if (isSmoke) {
    setTimeout(() => {
      writeSmokeResult({ ok: false, error: "smoke timeout (300s)" });
      app.exit(2);
    }, 300_000).unref();
  }
  try {
    const splash = isSmoke ? null : createSplash();
    const started = await boot();
    if (started === false) {
      if (splash && !splash.isDestroyed()) splash.close();
      return; // relaunching
    }
    if (isSmoke) {
      await runSmokeTest();
      return;
    }
    createWindow();
    if (splash && !splash.isDestroyed()) splash.close();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  } catch (e) {
    const msg = String((e && e.message) || e);
    log("boot failed:", msg);
    if (isSmoke) {
      writeSmokeResult({ ok: false, error: `boot failed: ${msg}` });
      await shutdown();
      app.exit(1);
    } else {
      dialog.showErrorBox(
        PRODUCT,
        "The studio could not start:\n\n" +
          msg +
          "\n\n— — —\nFull log: " +
          LOG_FILE +
          "\nYour data is kept in:\n" +
          DATA_ROOT +
          "\n\nCommon fixes:\n" +
          "• Start the app normally (double-click) — do NOT right-click Run as administrator.\n" +
          "• Allow GeminiStoryStudio (and postgres.exe inside it) in Windows Security / antivirus.\n" +
          "• Close any other GeminiStoryStudio windows, then start it again.\n" +
          "• The app already cleans up leftover database processes from earlier sessions — if a shared-memory error still appears, restart Windows and try again.",
      );
      await shutdown();
      app.exit(1);
    }
  }
});

app.on("window-all-closed", async () => {
  await shutdown();
  app.quit();
});

app.on("before-quit", async () => {
  await shutdown();
});

process.on("uncaughtException", (e) => {
  log("uncaught exception:", String((e && e.stack) || e));
  if (isSmoke) {
    writeSmokeResult({ ok: false, error: `uncaught: ${String((e && e.message) || e)}` });
  }
  shutdown().then(() => app.exit(1));
});
process.on("unhandledRejection", (e) => {
  log("unhandled rejection:", String(e));
});
