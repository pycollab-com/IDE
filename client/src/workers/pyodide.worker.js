import { STDERR, STDOUT, attachOutputRingBuffer, writeOutput } from "../runtime/outputRingBuffer";

// Stop and timeouts are driven by the main thread writing to the shared
// interrupt buffer: this worker is busy inside Python while a run is active and
// cannot service messages until it finishes. Program output goes back the same
// way, through a shared ring the page drains once per frame.
const CONTROL_READ = 0;
const CONTROL_WRITE = 1;
const CONTROL_CLOSED = 2;

let pyodide = null;
let runtimeConfig = null;
let interruptBuffer = null;
let outputRing = null;
let stdinControl = null;
let stdinData = null;
let running = false;
let pyodideImportToPackage = new Map();
let packageIndexLoad = null;
const FALLBACK_IMPORT_PACKAGE_ALIASES = new Map([
  ["pil", "pillow"],
  ["sklearn", "scikit-learn"],
  ["bs4", "beautifulsoup4"],
  ["yaml", "pyyaml"],
]);

function post(type, payload = {}) {
  self.postMessage({ type, ...payload });
}

const stopRequested = () => Atomics.load(interruptBuffer, 0) !== 0;

function outputWriter(stream) {
  return {
    write(buffer) {
      writeOutput(outputRing, stream, buffer, stopRequested);
      return buffer.length;
    },
  };
}

function safeStringify(value) {
  const seen = new WeakSet();
  return JSON.stringify(value, (key, nested) => {
    if (typeof nested === "object" && nested !== null) {
      if (seen.has(nested)) return "[Circular]";
      seen.add(nested);
    }
    return nested;
  });
}

function normalizeError(err) {
  if (!err) return "Unknown runtime error.";
  if (typeof err === "string") return err;
  if (err.message) {
    if (typeof err.message === "string") return err.message;
    try {
      return safeStringify(err.message);
    } catch {
      return String(err.message);
    }
  }
  if (typeof err === "object") {
    try {
      const asJson = safeStringify(err);
      if (asJson && asJson !== "{}") return asJson;
    } catch {
      // Fall through to String coercion.
    }
  }
  return String(err);
}

function parseErrno(err) {
  if (!err || typeof err !== "object") return null;
  if (typeof err.errno === "number") return err.errno;
  return null;
}

function parseErrorCode(err) {
  if (!err || typeof err !== "object") return "";
  if (typeof err.code === "string") return err.code.toUpperCase();
  return "";
}

function parseErrorText(err) {
  const text = normalizeError(err);
  return typeof text === "string" ? text.toUpperCase() : "";
}

function normalizePackageName(name) {
  return String(name || "").trim().toLowerCase();
}

function resolveAbsoluteUrl(input, fallbackBase = self.location.href) {
  return new URL(String(input || ""), fallbackBase).toString();
}

function formatModuleNotFoundError(names) {
  const unique = [];
  const seen = new Set();
  for (const name of names || []) {
    const normalized = normalizePackageName(name);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    unique.push(normalized);
  }
  if (!unique.length) {
    return "Module not found.";
  }
  if (unique.length === 1) {
    return `Module not found: ${unique[0]}`;
  }
  return `Modules not found: ${unique.join(", ")}`;
}

// These substrings are matched against parseErrorText(err), based on
// pyodide.loadPackage failures observed in Pyodide v0.29.x (for example:
// "No known package with name ..." / "No such package ...").
// Message text can change across Pyodide versions, so verify/update these
// patterns when bumping runtime versions:
// https://pyodide.org/en/stable/usage/loading-packages.html
function isUnknownPyodidePackageError(err) {
  const text = parseErrorText(err);
  return text.includes("NO KNOWN PACKAGE") || text.includes("NO SUCH PACKAGE");
}

function resolvePyodidePackageForModule(moduleName) {
  const normalized = normalizePackageName(moduleName);
  if (!normalized) return "";
  const fromLock = pyodideImportToPackage.get(normalized);
  if (fromLock) return fromLock;
  const alias = FALLBACK_IMPORT_PACKAGE_ALIASES.get(normalized);
  if (alias) return alias;
  return normalized;
}

async function hydratePyodidePackageIndex(base) {
  pyodideImportToPackage = new Map();
  const lockUrl = new URL("pyodide-lock.json", base).toString();
  try {
    const response = await fetch(lockUrl);
    if (!response.ok) return;
    const lockfile = await response.json();
    const packages = lockfile?.packages;
    if (!packages || typeof packages !== "object") return;

    for (const [packageName, packageMeta] of Object.entries(packages)) {
      const normalizedPackage = normalizePackageName(packageName);
      if (!normalizedPackage) continue;

      if (!pyodideImportToPackage.has(normalizedPackage)) {
        pyodideImportToPackage.set(normalizedPackage, normalizedPackage);
      }

      const imports = Array.isArray(packageMeta?.imports) ? packageMeta.imports : [];
      for (const importName of imports) {
        const normalizedImport = normalizePackageName(importName);
        if (!normalizedImport || pyodideImportToPackage.has(normalizedImport)) continue;
        pyodideImportToPackage.set(normalizedImport, normalizedPackage);
      }
    }
  } catch (err) {
    console.warn(
      `[pyodide] Failed to load pyodide lockfile: ${lockUrl}. Falling back to direct import-name package resolution.`,
      err,
    );
    // Fall back to direct import-name package resolution when lockfile lookup fails.
  }
}

function isFsNoSuchFileError(err) {
  const errno = parseErrno(err);
  if (errno === 2 || errno === 44) return true;
  const code = parseErrorCode(err);
  if (code === "ENOENT") return true;
  const text = parseErrorText(err);
  return text.includes("ENOENT") || text.includes("NO SUCH FILE") || text.includes("NO SUCH FILE OR DIRECTORY");
}

function isFsAlreadyExistsError(err) {
  const errno = parseErrno(err);
  if (errno === 17 || errno === 20) return true;
  const code = parseErrorCode(err);
  if (code === "EEXIST") return true;
  const text = parseErrorText(err);
  return text.includes("EEXIST") || text.includes("FILE EXISTS");
}

function isKeyboardInterrupt(err) {
  const message = normalizeError(err);
  return message.includes("KeyboardInterrupt") || message.includes("InterruptedError");
}

function normalizeProjectPath(rawName) {
  const name = String(rawName || "").replace(/\\/g, "/").trim();
  if (!name) {
    throw new Error("Project file name cannot be empty.");
  }
  if (name.startsWith("/") || name.includes("\u0000")) {
    throw new Error(`Unsafe project file path: ${rawName}`);
  }
  const parts = [];
  for (const part of name.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      throw new Error(`Unsafe project file path: ${rawName}`);
    }
    parts.push(part);
  }
  if (!parts.length) {
    throw new Error(`Invalid project file path: ${rawName}`);
  }
  return parts.join("/");
}

function fsPathForProjectPath(projectPath) {
  return `/workspace/${projectPath}`;
}

function ensureFsDir(path) {
  try {
    pyodide.FS.mkdir(path);
  } catch (err) {
    if (!isFsAlreadyExistsError(err)) {
      throw err;
    }
  }
}

function ensureFsParents(path) {
  const parts = path.split("/").filter(Boolean);
  let cursor = "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    cursor += `/${parts[i]}`;
    ensureFsDir(cursor);
  }
}

function removeFsTree(path) {
  const entries = pyodide.FS.readdir(path);
  for (const entry of entries) {
    if (entry === "." || entry === "..") continue;
    const child = `${path}/${entry}`;
    const stat = pyodide.FS.stat(child);
    if (pyodide.FS.isDir(stat.mode)) {
      removeFsTree(child);
    } else {
      pyodide.FS.unlink(child);
    }
  }
  pyodide.FS.rmdir(path);
}

function resetWorkspace() {
  try {
    removeFsTree("/workspace");
  } catch (err) {
    if (!isFsNoSuchFileError(err)) {
      throw err;
    }
  }
  ensureFsDir("/workspace");
}

function closeStdin() {
  Atomics.store(stdinControl, CONTROL_CLOSED, 1);
  Atomics.notify(stdinControl, CONTROL_WRITE, 1);
}

function readSharedStdinBytes(maxBytes) {
  const size = stdinData.length;
  while (true) {
    const read = Atomics.load(stdinControl, CONTROL_READ);
    const write = Atomics.load(stdinControl, CONTROL_WRITE);
    if (read !== write) {
      break;
    }
    if (Atomics.load(stdinControl, CONTROL_CLOSED) === 1) {
      return null;
    }
    Atomics.wait(stdinControl, CONTROL_WRITE, write, 1000);
  }

  const out = [];
  let read = Atomics.load(stdinControl, CONTROL_READ);
  const write = Atomics.load(stdinControl, CONTROL_WRITE);
  while (read !== write && out.length < maxBytes) {
    out.push(stdinData[read]);
    read = (read + 1) % size;
  }
  Atomics.store(stdinControl, CONTROL_READ, read);
  return new Uint8Array(out);
}

function readStdin(buffer) {
  const chunk = readSharedStdinBytes(buffer.length);
  if (chunk === null) {
    return 0;
  }
  buffer.set(chunk);
  return chunk.length;
}

function buildLocalModuleNames(files) {
  const localModules = new Set();
  for (const file of files) {
    const parts = file.projectPath.split("/");
    const base = parts[parts.length - 1];
    if (base.endsWith(".py")) {
      const stem = base.slice(0, -3).toLowerCase();
      if (stem && stem !== "__init__") {
        localModules.add(stem);
      }
      if (stem === "__init__" && parts.length > 1) {
        localModules.add(parts[parts.length - 2].toLowerCase());
      }
    }
    if (parts.length > 1) {
      localModules.add(parts[0].toLowerCase());
    }
  }
  return localModules;
}

async function discoverImports(files) {
  const payload = files.map((f) => ({ name: f.projectPath, content: f.content || "" }));
  pyodide.globals.set("__pycollab_files_json", JSON.stringify(payload));
  try {
    const raw = await pyodide.runPythonAsync(`
import ast
import json
import sys

files = json.loads(__pycollab_files_json)
stdlib = set(getattr(sys, "stdlib_module_names", []))
imports = set()
for item in files:
    source = item.get("content") or ""
    filename = item.get("name") or "<file>"
    try:
        tree = ast.parse(source, filename=filename)
    except SyntaxError:
        continue
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = (alias.name or "").split(".", 1)[0]
                if root:
                    imports.add(root)
        elif isinstance(node, ast.ImportFrom):
            module = node.module or ""
            root = module.split(".", 1)[0] if module else ""
            if root:
                imports.add(root)
json.dumps(sorted(name for name in imports if name and name not in stdlib))
    `);
    return JSON.parse(raw);
  } finally {
    pyodide.globals.delete("__pycollab_files_json");
  }
}

async function enforcePackagePolicy(files, allowedPackages) {
  const localModules = buildLocalModuleNames(files);
  const discovered = await discoverImports(files);
  const requiredModules = [];
  const seenModules = new Set();
  for (const name of discovered) {
    const normalized = normalizePackageName(name);
    if (!normalized || localModules.has(normalized) || seenModules.has(normalized)) {
      continue;
    }
    seenModules.add(normalized);
    requiredModules.push(normalized);
  }

  const enforceAllowlist = allowedPackages.size > 0;
  const blockedModules = [];
  const packagesToLoad = [];
  const seenPackages = new Set();

  if (requiredModules.length) {
    // Only programs importing third-party packages need the index.
    packageIndexLoad ??= hydratePyodidePackageIndex(runtimeConfig.base);
    await packageIndexLoad;
  }
  for (const moduleName of requiredModules) {
    const packageName = resolvePyodidePackageForModule(moduleName);
    const isAllowed =
      !enforceAllowlist || allowedPackages.has(moduleName) || allowedPackages.has(packageName);
    if (!isAllowed) {
      blockedModules.push(moduleName);
      continue;
    }
    if (packageName && !seenPackages.has(packageName)) {
      seenPackages.add(packageName);
      packagesToLoad.push(packageName);
    }
  }

  if (blockedModules.length) {
    throw new Error(formatModuleNotFoundError(blockedModules));
  }

  for (const pkg of packagesToLoad) {
    try {
      await pyodide.loadPackage(pkg);
    } catch (err) {
      if (isUnknownPyodidePackageError(err)) {
        // Let Python raise a standard ModuleNotFoundError when execution starts.
        continue;
      }
      throw err;
    }
  }
}

async function patchMicropipInstall(allowedPackages) {
  pyodide.globals.set("__pycollab_allowed_packages_json", JSON.stringify([...allowedPackages]));
  try {
    await pyodide.runPythonAsync(`
import json
import re

allowed = set(json.loads(__pycollab_allowed_packages_json))

def _normalize_req(req):
    text = str(req or "").strip().lower()
    text = re.split(r"[<>=!~\\[]", text, maxsplit=1)[0].strip()
    return text

try:
    import micropip
except Exception:
    micropip = None

if micropip is not None:
    if not hasattr(micropip, "__pycollab_orig_install__"):
        micropip.__pycollab_orig_install__ = micropip.install

    async def _pycollab_guarded_install(requirements, *args, **kwargs):
        reqs = requirements if isinstance(requirements, (list, tuple, set)) else [requirements]
        blocked = []
        for req in reqs:
            pkg = _normalize_req(req)
            if pkg and pkg not in allowed:
                blocked.append(pkg)
        if blocked:
            names = ", ".join(sorted(set(blocked)))
            raise RuntimeError(f"Module not found: {names}")
        return await micropip.__pycollab_orig_install__(requirements, *args, **kwargs)

    micropip.install = _pycollab_guarded_install
    `);
  } finally {
    pyodide.globals.delete("__pycollab_allowed_packages_json");
  }
}

function selectEntryFile(files, entryFileId) {
  const explicit = files.find((f) => f.id === entryFileId);
  if (explicit) {
    return explicit;
  }
  const mainFile = files.find((f) => f.projectPath === "main.py");
  if (mainFile) {
    return mainFile;
  }
  return files[0];
}

async function runProjectFiles(files, entryFileId) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("No files in project.");
  }

  const materialized = files.map((file) => ({
    id: Number(file.id),
    projectPath: normalizeProjectPath(file.name || ""),
    content: typeof file.content === "string" ? file.content : "",
  }));

  resetWorkspace();
  for (const file of materialized) {
    const path = fsPathForProjectPath(file.projectPath);
    ensureFsParents(path);
    pyodide.FS.writeFile(path, file.content, { encoding: "utf8" });
  }

  const entry = selectEntryFile(materialized, entryFileId);
  const entryPath = fsPathForProjectPath(entry.projectPath);
  const allowedPackages = new Set((runtimeConfig.allowed_packages || []).map((pkg) => String(pkg).toLowerCase()));
  await enforcePackagePolicy(materialized, allowedPackages);

  pyodide.globals.set("__pycollab_entry_path", entryPath);
  try {
    const returnCode = await pyodide.runPythonAsync(`
import runpy
import sys
import traceback

_workspace = "/workspace"
_entry = __pycollab_entry_path
_prev_path = list(sys.path)
if _workspace not in sys.path:
    sys.path.insert(0, _workspace)

_code = 0
try:
    runpy.run_path(_entry, run_name="__main__")
except SystemExit as exc:
    _exit_code = exc.code
    if _exit_code is None:
        _code = 0
    elif isinstance(_exit_code, int):
        _code = _exit_code
    else:
        print(_exit_code, file=sys.stderr)
        _code = 1
except KeyboardInterrupt:
    _code = 130
except BaseException:
    traceback.print_exc()
    _code = 1
finally:
    sys.path[:] = _prev_path

_code
    `);
    return Number(returnCode);
  } finally {
    pyodide.globals.delete("__pycollab_entry_path");
  }
}

async function loadRuntime(config, buffers) {
  runtimeConfig = {
    pyodide_base_url: String(config?.pyodide_base_url || "").trim(),
    allowed_packages: Array.isArray(config?.allowed_packages) ? config.allowed_packages : [],
  };
  if (
    !buffers?.interrupt ||
    !buffers?.stdinControl ||
    !buffers?.stdinData ||
    !buffers?.outputControl ||
    !buffers?.outputData
  ) {
    throw new Error("Missing shared runtime buffers.");
  }
  interruptBuffer = new Int32Array(buffers.interrupt);
  outputRing = attachOutputRingBuffer({ controlBuffer: buffers.outputControl, dataBuffer: buffers.outputData });
  stdinControl = new Int32Array(buffers.stdinControl);
  stdinData = new Uint8Array(buffers.stdinData);

  if (!runtimeConfig.pyodide_base_url) {
    throw new Error("Missing pyodide_base_url runtime config.");
  }

  const base = runtimeConfig.pyodide_base_url.endsWith("/")
    ? runtimeConfig.pyodide_base_url
    : `${runtimeConfig.pyodide_base_url}/`;
  const absoluteBase = resolveAbsoluteUrl(base);

  if (!self.loadPyodide) {
    importScripts(resolveAbsoluteUrl("pyodide.js", absoluteBase));
  }

  runtimeConfig.base = absoluteBase;
  pyodide = await self.loadPyodide({ indexURL: absoluteBase });
  pyodide.setStdout(outputWriter(STDOUT));
  pyodide.setStderr(outputWriter(STDERR));
  pyodide.setStdin({
    read(buffer) {
      return readStdin(buffer);
    },
  });
  pyodide.setInterruptBuffer(interruptBuffer);
  const allowedPackages = new Set(runtimeConfig.allowed_packages.map((pkg) => String(pkg).toLowerCase()));
  if (allowedPackages.size) {
    await patchMicropipInstall(allowedPackages);
  }
}

async function handleRun(message) {
  if (running) {
    post("STDERR", { data: "[compiler] Runtime already has an active run.\n" });
    return;
  }
  if (!pyodide) {
    post("RUNTIME_ERROR", { message: "Runtime is not ready." });
    return;
  }

  running = true;
  Atomics.store(interruptBuffer, 0, 0);
  Atomics.store(stdinControl, CONTROL_CLOSED, 0);
  post("STATUS", { state: "running" });

  let returnCode = 1;
  try {
    returnCode = await runProjectFiles(
      Array.isArray(message.files) ? message.files : [],
      message.entryFileId == null ? null : Number(message.entryFileId),
    );
  } catch (err) {
    if (isKeyboardInterrupt(err)) {
      returnCode = 130;
    } else {
      post("STDERR", { data: `[compiler] ${normalizeError(err)}\n` });
      returnCode = 1;
    }
  } finally {
    running = false;
    closeStdin();
    post("RUN_RESULT", { runId: message.runId, returnCode });
    post("STATUS", { state: "stopped" });
  }
}

self.onmessage = async (event) => {
  const message = event.data || {};
  try {
    if (message.type === "BOOT") {
      await loadRuntime(message.config || {}, message.buffers || {});
      post("RUNTIME_READY");
      return;
    }
    if (message.type === "RUN") {
      await handleRun(message);
    }
  } catch (err) {
    post("RUNTIME_ERROR", { message: normalizeError(err) });
    if (running) {
      running = false;
      closeStdin();
      post("STATUS", { state: "stopped" });
    }
  }
};

self.addEventListener("error", (event) => {
  post("RUNTIME_ERROR", { message: normalizeError(event.error || event.message) });
});
self.addEventListener("unhandledrejection", (event) => {
  post("RUNTIME_ERROR", { message: normalizeError(event.reason) });
});
