(function(){function e({controlBuffer:e,dataBuffer:t}){return{controlBuffer:e,dataBuffer:t,control:new Int32Array(e),data:new Uint8Array(t),size:t.byteLength}}function t(e){let t=Atomics.load(e.control,0);return(Atomics.load(e.control,1)-t+e.size)%e.size}function n(e,t,n){let r=Math.min(n.length,e.size-t);return e.data.set(n.subarray(0,r),t),r<n.length&&e.data.set(n.subarray(r),0),(t+n.length)%e.size}function r(e,r,i,a=()=>!1){let o=Math.min(65535,e.size-1-3);for(let s=0;s<i.length;s+=o){let c=i.subarray(s,Math.min(i.length,s+o)),l=3+c.length;for(;e.size-1-t(e)<l;){if(a())return!1;Atomics.wait(e.control,0,Atomics.load(e.control,0),50)}let u=Atomics.load(e.control,1);u=n(e,u,Uint8Array.of(r,c.length&255,c.length>>8)),u=n(e,u,c),Atomics.store(e.control,1,u)}return!0}let i=null,a=null,o=null,s=null,c=null,l=null,u=!1,d=/* @__PURE__ */ new Map,f=null,p=/* @__PURE__ */ new Map([[`pil`,`pillow`],[`sklearn`,`scikit-learn`],[`bs4`,`beautifulsoup4`],[`yaml`,`pyyaml`]]);function m(e,t={}){self.postMessage({type:e,...t})}let h=()=>Atomics.load(o,0)!==0;function g(e){return{write(t){return r(s,e,t,h),t.length}}}function _(e){let t=/* @__PURE__ */ new WeakSet;return JSON.stringify(e,(e,n)=>{if(typeof n==`object`&&n){if(t.has(n))return`[Circular]`;t.add(n)}return n})}function v(e){if(!e)return`Unknown runtime error.`;if(typeof e==`string`)return e;if(e.message){if(typeof e.message==`string`)return e.message;try{return _(e.message)}catch{return String(e.message)}}if(typeof e==`object`)try{let t=_(e);if(t&&t!==`{}`)return t}catch{}return String(e)}function y(e){return!e||typeof e!=`object`?null:typeof e.errno==`number`?e.errno:null}function b(e){return!e||typeof e!=`object`?``:typeof e.code==`string`?e.code.toUpperCase():``}function x(e){let t=v(e);return typeof t==`string`?t.toUpperCase():``}function S(e){return String(e||``).trim().toLowerCase()}function C(e,t=self.location.href){return new URL(String(e||``),t).toString()}function w(e){let t=[],n=/* @__PURE__ */ new Set;for(let r of e||[]){let e=S(r);e&&!n.has(e)&&(n.add(e),t.push(e))}return t.length?t.length===1?`Module not found: ${t[0]}`:`Modules not found: ${t.join(`, `)}`:`Module not found.`}function T(e){let t=x(e);return t.includes(`NO KNOWN PACKAGE`)||t.includes(`NO SUCH PACKAGE`)}function E(e){let t=S(e);return t?d.get(t)||p.get(t)||t:``}async function D(e){d=/* @__PURE__ */ new Map;let t=new URL(`pyodide-lock.json`,e).toString();try{let e=await fetch(t);if(!e.ok)return;let n=(await e.json())?.packages;if(!n||typeof n!=`object`)return;for(let[e,t]of Object.entries(n)){let n=S(e);if(!n)continue;d.has(n)||d.set(n,n);let r=Array.isArray(t?.imports)?t.imports:[];for(let e of r){let t=S(e);t&&!d.has(t)&&d.set(t,n)}}}catch(e){console.warn(`[pyodide] Failed to load pyodide lockfile: ${t}. Falling back to direct import-name package resolution.`,e)}}function O(e){let t=y(e);if(t===2||t===44||b(e)===`ENOENT`)return!0;let n=x(e);return n.includes(`ENOENT`)||n.includes(`NO SUCH FILE`)||n.includes(`NO SUCH FILE OR DIRECTORY`)}function k(e){let t=y(e);if(t===17||t===20||b(e)===`EEXIST`)return!0;let n=x(e);return n.includes(`EEXIST`)||n.includes(`FILE EXISTS`)}function A(e){let t=v(e);return t.includes(`KeyboardInterrupt`)||t.includes(`InterruptedError`)}function j(e){let t=String(e||``).replace(/\\/g,`/`).trim();if(!t)throw Error(`Project file name cannot be empty.`);if(t.startsWith(`/`)||t.includes(`\0`))throw Error(`Unsafe project file path: ${e}`);let n=[];for(let r of t.split(`/`))if(r&&r!==`.`){if(r===`..`)throw Error(`Unsafe project file path: ${e}`);n.push(r)}if(!n.length)throw Error(`Invalid project file path: ${e}`);return n.join(`/`)}function M(e){return`/workspace/${e}`}function N(e){try{i.FS.mkdir(e)}catch(e){if(!k(e))throw e}}function P(e){let t=e.split(`/`).filter(Boolean),n=``;for(let e=0;e<t.length-1;e+=1)n+=`/${t[e]}`,N(n)}function F(e){let t=i.FS.readdir(e);for(let n of t){if(n===`.`||n===`..`)continue;let t=`${e}/${n}`,r=i.FS.stat(t);i.FS.isDir(r.mode)?F(t):i.FS.unlink(t)}i.FS.rmdir(e)}function I(){try{F(`/workspace`)}catch(e){if(!O(e))throw e}N(`/workspace`)}function L(){Atomics.store(c,2,1),Atomics.notify(c,1,1)}function R(e){let t=l.length;for(;;){let e=Atomics.load(c,0),t=Atomics.load(c,1);if(e!==t)break;if(Atomics.load(c,2)===1)return null;Atomics.wait(c,1,t,1e3)}let n=[],r=Atomics.load(c,0),i=Atomics.load(c,1);for(;r!==i&&n.length<e;)n.push(l[r]),r=(r+1)%t;return Atomics.store(c,0,r),new Uint8Array(n)}function z(e){let t=R(e.length);return t===null?0:(e.set(t),t.length)}function B(e){let t=/* @__PURE__ */ new Set;for(let n of e){let e=n.projectPath.split(`/`),r=e[e.length-1];if(r.endsWith(`.py`)){let n=r.slice(0,-3).toLowerCase();n&&n!==`__init__`&&t.add(n),n===`__init__`&&e.length>1&&t.add(e[e.length-2].toLowerCase())}e.length>1&&t.add(e[0].toLowerCase())}return t}async function V(e){let t=e.map(e=>({name:e.projectPath,content:e.content||``}));i.globals.set(`__pycollab_files_json`,JSON.stringify(t));try{let e=await i.runPythonAsync(`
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
    `);return JSON.parse(e)}finally{i.globals.delete(`__pycollab_files_json`)}}async function H(e,t){let n=B(e),r=await V(e),o=[],s=/* @__PURE__ */ new Set;for(let e of r){let t=S(e);!t||n.has(t)||s.has(t)||(s.add(t),o.push(t))}let c=t.size>0,l=[],u=[],d=/* @__PURE__ */ new Set;o.length&&(f??=D(a.base),await f);for(let e of o){let n=E(e);!c||t.has(e)||t.has(n)?n&&!d.has(n)&&(d.add(n),u.push(n)):l.push(e)}if(l.length)throw Error(w(l));for(let e of u)try{await i.loadPackage(e)}catch(e){if(T(e))continue;throw e}}async function U(e){i.globals.set(`__pycollab_allowed_packages_json`,JSON.stringify([...e]));try{await i.runPythonAsync(`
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
    `)}finally{i.globals.delete(`__pycollab_allowed_packages_json`)}}function W(e,t){return e.find(e=>e.id===t)||e.find(e=>e.projectPath===`main.py`)||e[0]}async function G(e,t){if(!Array.isArray(e)||e.length===0)throw Error(`No files in project.`);let n=e.map(e=>({id:Number(e.id),projectPath:j(e.name||``),content:typeof e.content==`string`?e.content:``}));I();for(let e of n){let t=M(e.projectPath);P(t),i.FS.writeFile(t,e.content,{encoding:`utf8`})}let r=M(W(n,t).projectPath);await H(n,new Set((a.allowed_packages||[]).map(e=>String(e).toLowerCase()))),i.globals.set(`__pycollab_entry_path`,r);try{let e=await i.runPythonAsync(`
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
    `);return Number(e)}finally{i.globals.delete(`__pycollab_entry_path`)}}async function K(t,n){if(a={pyodide_base_url:String(t?.pyodide_base_url||``).trim(),allowed_packages:Array.isArray(t?.allowed_packages)?t.allowed_packages:[]},!n?.interrupt||!n?.stdinControl||!n?.stdinData||!n?.outputControl||!n?.outputData)throw Error(`Missing shared runtime buffers.`);if(o=new Int32Array(n.interrupt),s=e({controlBuffer:n.outputControl,dataBuffer:n.outputData}),c=new Int32Array(n.stdinControl),l=new Uint8Array(n.stdinData),!a.pyodide_base_url)throw Error(`Missing pyodide_base_url runtime config.`);let r=C(a.pyodide_base_url.endsWith(`/`)?a.pyodide_base_url:`${a.pyodide_base_url}/`);self.loadPyodide||importScripts(C(`pyodide.js`,r)),a.base=r,i=await self.loadPyodide({indexURL:r}),i.setStdout(g(1)),i.setStderr(g(2)),i.setStdin({read(e){return z(e)}}),i.setInterruptBuffer(o);let u=new Set(a.allowed_packages.map(e=>String(e).toLowerCase()));u.size&&await U(u)}async function q(e){if(u){m(`STDERR`,{data:`[compiler] Runtime already has an active run.
`});return}if(!i){m(`RUNTIME_ERROR`,{message:`Runtime is not ready.`});return}u=!0,Atomics.store(o,0,0),Atomics.store(c,2,0),m(`STATUS`,{state:`running`});let t=1;try{t=await G(Array.isArray(e.files)?e.files:[],e.entryFileId==null?null:Number(e.entryFileId))}catch(e){A(e)?t=130:(m(`STDERR`,{data:`[compiler] ${v(e)}\n`}),t=1)}finally{u=!1,L(),m(`RUN_RESULT`,{runId:e.runId,returnCode:t}),m(`STATUS`,{state:`stopped`})}}self.onmessage=async e=>{let t=e.data||{};try{if(t.type===`BOOT`){await K(t.config||{},t.buffers||{}),m(`RUNTIME_READY`);return}t.type===`RUN`&&await q(t)}catch(e){m(`RUNTIME_ERROR`,{message:v(e)}),u&&(u=!1,L(),m(`STATUS`,{state:`stopped`}))}},self.addEventListener(`error`,e=>{m(`RUNTIME_ERROR`,{message:v(e.error||e.message)})}),self.addEventListener(`unhandledrejection`,e=>{m(`RUNTIME_ERROR`,{message:v(e.reason)})})})();