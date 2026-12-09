(function(){let e=null,t=null,n=null,r=null,i=null,a=!1,o=/* @__PURE__ */ new Map,s=/* @__PURE__ */ new Map([[`pil`,`pillow`],[`sklearn`,`scikit-learn`],[`bs4`,`beautifulsoup4`],[`yaml`,`pyyaml`]]);function c(e,t={}){self.postMessage({type:e,...t})}function l(e){let t=new TextDecoder;return n=>{let r=t.decode(new Uint8Array([n]),{stream:!0});r&&c(e,{data:r})}}function u(e){let t=/* @__PURE__ */ new WeakSet;return JSON.stringify(e,(e,n)=>{if(typeof n==`object`&&n){if(t.has(n))return`[Circular]`;t.add(n)}return n})}function d(e){if(!e)return`Unknown runtime error.`;if(typeof e==`string`)return e;if(e.message){if(typeof e.message==`string`)return e.message;try{return u(e.message)}catch{return String(e.message)}}if(typeof e==`object`)try{let t=u(e);if(t&&t!==`{}`)return t}catch{}return String(e)}function f(e){return!e||typeof e!=`object`?null:typeof e.errno==`number`?e.errno:null}function p(e){return!e||typeof e!=`object`?``:typeof e.code==`string`?e.code.toUpperCase():``}function m(e){let t=d(e);return typeof t==`string`?t.toUpperCase():``}function h(e){return String(e||``).trim().toLowerCase()}function g(e,t=self.location.href){return new URL(String(e||``),t).toString()}function _(e){let t=[],n=/* @__PURE__ */ new Set;for(let r of e||[]){let e=h(r);e&&!n.has(e)&&(n.add(e),t.push(e))}return t.length?t.length===1?`Module not found: ${t[0]}`:`Modules not found: ${t.join(`, `)}`:`Module not found.`}function v(e){let t=m(e);return t.includes(`NO KNOWN PACKAGE`)||t.includes(`NO SUCH PACKAGE`)}function y(e){let t=h(e);return t?o.get(t)||s.get(t)||t:``}async function b(e){o=/* @__PURE__ */ new Map;let t=new URL(`pyodide-lock.json`,e).toString();try{let e=await fetch(t);if(!e.ok)return;let n=(await e.json())?.packages;if(!n||typeof n!=`object`)return;for(let[e,t]of Object.entries(n)){let n=h(e);if(!n)continue;o.has(n)||o.set(n,n);let r=Array.isArray(t?.imports)?t.imports:[];for(let e of r){let t=h(e);t&&!o.has(t)&&o.set(t,n)}}}catch(e){console.warn(`[pyodide] Failed to load pyodide lockfile: ${t}. Falling back to direct import-name package resolution.`,e)}}function x(e){let t=f(e);if(t===2||t===44||p(e)===`ENOENT`)return!0;let n=m(e);return n.includes(`ENOENT`)||n.includes(`NO SUCH FILE`)||n.includes(`NO SUCH FILE OR DIRECTORY`)}function S(e){let t=f(e);if(t===17||t===20||p(e)===`EEXIST`)return!0;let n=m(e);return n.includes(`EEXIST`)||n.includes(`FILE EXISTS`)}function C(e){let t=d(e);return t.includes(`KeyboardInterrupt`)||t.includes(`InterruptedError`)}function w(e){let t=String(e||``).replace(/\\/g,`/`).trim();if(!t)throw Error(`Project file name cannot be empty.`);if(t.startsWith(`/`)||t.includes(`\0`))throw Error(`Unsafe project file path: ${e}`);let n=[];for(let r of t.split(`/`))if(r&&r!==`.`){if(r===`..`)throw Error(`Unsafe project file path: ${e}`);n.push(r)}if(!n.length)throw Error(`Invalid project file path: ${e}`);return n.join(`/`)}function T(e){return`/workspace/${e}`}function E(t){try{e.FS.mkdir(t)}catch(e){if(!S(e))throw e}}function D(e){let t=e.split(`/`).filter(Boolean),n=``;for(let e=0;e<t.length-1;e+=1)n+=`/${t[e]}`,E(n)}function O(t){let n=e.FS.readdir(t);for(let r of n){if(r===`.`||r===`..`)continue;let n=`${t}/${r}`,i=e.FS.stat(n);e.FS.isDir(i.mode)?O(n):e.FS.unlink(n)}e.FS.rmdir(t)}function k(){try{O(`/workspace`)}catch(e){if(!x(e))throw e}E(`/workspace`)}function A(){Atomics.store(r,2,1),Atomics.notify(r,1,1)}function j(e){let t=i.length;for(;;){let e=Atomics.load(r,0),t=Atomics.load(r,1);if(e!==t)break;if(Atomics.load(r,2)===1)return null;Atomics.wait(r,1,t,1e3)}let n=[],a=Atomics.load(r,0),o=Atomics.load(r,1);for(;a!==o&&n.length<e;)n.push(i[a]),a=(a+1)%t;return Atomics.store(r,0,a),new Uint8Array(n)}function M(e){let t=j(e.length);return t===null?0:(e.set(t),t.length)}function N(e){let t=/* @__PURE__ */ new Set;for(let n of e){let e=n.projectPath.split(`/`),r=e[e.length-1];if(r.endsWith(`.py`)){let n=r.slice(0,-3).toLowerCase();n&&n!==`__init__`&&t.add(n),n===`__init__`&&e.length>1&&t.add(e[e.length-2].toLowerCase())}e.length>1&&t.add(e[0].toLowerCase())}return t}async function P(t){let n=t.map(e=>({name:e.projectPath,content:e.content||``}));e.globals.set(`__pycollab_files_json`,JSON.stringify(n));try{let t=await e.runPythonAsync(`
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
    `);return JSON.parse(t)}finally{e.globals.delete(`__pycollab_files_json`)}}async function F(t,n){let r=N(t),i=await P(t),a=[],o=/* @__PURE__ */ new Set;for(let e of i){let t=h(e);!t||r.has(t)||o.has(t)||(o.add(t),a.push(t))}let s=n.size>0,c=[],l=[],u=/* @__PURE__ */ new Set;for(let e of a){let t=y(e);!s||n.has(e)||n.has(t)?t&&!u.has(t)&&(u.add(t),l.push(t)):c.push(e)}if(c.length)throw Error(_(c));for(let t of l)try{await e.loadPackage(t)}catch(e){if(v(e))continue;throw e}}async function I(t){if(!(t instanceof Set)||t.size===0)await e.runPythonAsync(`
try:
    import micropip
except Exception:
    micropip = None

if micropip is not None and hasattr(micropip, "__pycollab_orig_install__"):
    micropip.install = micropip.__pycollab_orig_install__
    `);else{e.globals.set(`__pycollab_allowed_packages_json`,JSON.stringify([...t]));try{await e.runPythonAsync(`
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
    `)}finally{e.globals.delete(`__pycollab_allowed_packages_json`)}}}function L(e,t){return e.find(e=>e.id===t)||e.find(e=>e.projectPath===`main.py`)||e[0]}async function R(n,r){if(!Array.isArray(n)||n.length===0)throw Error(`No files in project.`);let i=n.map(e=>({id:Number(e.id),projectPath:w(e.name||``),content:typeof e.content==`string`?e.content:``}));k();for(let t of i){let n=T(t.projectPath);D(n),e.FS.writeFile(n,t.content,{encoding:`utf8`})}let a=T(L(i,r).projectPath);await F(i,new Set((t.allowed_packages||[]).map(e=>String(e).toLowerCase()))),e.globals.set(`__pycollab_entry_path`,a);try{let t=await e.runPythonAsync(`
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
    `);return Number(t)}finally{e.globals.delete(`__pycollab_entry_path`)}}async function z(a,o){if(t={pyodide_base_url:String(a?.pyodide_base_url||``).trim(),allowed_packages:Array.isArray(a?.allowed_packages)?a.allowed_packages:[]},!o?.interrupt||!o?.stdinControl||!o?.stdinData)throw Error(`Missing shared runtime buffers.`);if(n=new Int32Array(o.interrupt),r=new Int32Array(o.stdinControl),i=new Uint8Array(o.stdinData),!t.pyodide_base_url)throw Error(`Missing pyodide_base_url runtime config.`);let s=g(t.pyodide_base_url.endsWith(`/`)?t.pyodide_base_url:`${t.pyodide_base_url}/`);self.loadPyodide||importScripts(g(`pyodide.js`,s)),e=await self.loadPyodide({indexURL:s}),await b(s),e.setStdout({raw:l(`STDOUT`)}),e.setStderr({raw:l(`STDERR`)}),e.setStdin({read(e){return M(e)}}),e.setInterruptBuffer(n),await I(new Set(t.allowed_packages.map(e=>String(e).toLowerCase())))}async function B(t){if(a){c(`STDERR`,{data:`[compiler] Runtime already has an active run.
`});return}if(!e){c(`RUNTIME_ERROR`,{message:`Runtime is not ready.`});return}a=!0,Atomics.store(n,0,0),Atomics.store(r,2,0),c(`STATUS`,{state:`running`});let i=1;try{i=await R(Array.isArray(t.files)?t.files:[],t.entryFileId==null?null:Number(t.entryFileId))}catch(e){C(e)?i=130:(c(`STDERR`,{data:`[compiler] ${d(e)}\n`}),i=1)}finally{a=!1,A(),c(`RUN_RESULT`,{runId:t.runId,returnCode:i}),c(`STATUS`,{state:`stopped`})}}self.onmessage=async e=>{let t=e.data||{};try{if(t.type===`BOOT`){await z(t.config||{},t.buffers||{}),c(`RUNTIME_READY`);return}t.type===`RUN`&&await B(t)}catch(e){c(`RUNTIME_ERROR`,{message:d(e)}),a&&(a=!1,A(),c(`STATUS`,{state:`stopped`}))}},self.addEventListener(`error`,e=>{c(`RUNTIME_ERROR`,{message:d(e.error||e.message)})}),self.addEventListener(`unhandledrejection`,e=>{c(`RUNTIME_ERROR`,{message:d(e.reason)})})})();