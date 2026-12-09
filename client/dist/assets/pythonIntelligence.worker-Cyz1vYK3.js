(function(){let e=null,t=null,n=!1,r=/* @__PURE__ */ new Map,i=/* @__PURE__ */ new Map,a=``,o=`normal`,s=/* @__PURE__ */ new Map([[`pil`,`pillow`],[`sklearn`,`scikit-learn`],[`bs4`,`beautifulsoup4`],[`yaml`,`pyyaml`]]),c=Object.freeze([`jedi-0.19.2-py2.py3-none-any.whl`,`parso-0.8.5-py2.py3-none-any.whl`,`docstring_parser-0.14.1-py3-none-any.whl`,`pybricks-3.6.1-py3-none-any.whl`]),l=/* @__PURE__ */ new Set([`docstring_parser`,`jedi`,`micropython`,`parso`,`pybricks`,`uerrno`,`uio`,`ujson`,`umath`,`urandom`,`uselect`,`ustruct`,`usys`]),u=String.raw`
from __future__ import annotations

import json
import re

import docstring_parser
import jedi
from jedi.api.classes import BaseName, Name, ParamName, Signature

WORKSPACE_ROOT = "/workspace"


def _build_project(extra_sys_path):
    return jedi.Project(
        WORKSPACE_ROOT,
        added_sys_path=[path for path in (extra_sys_path or []) if path],
    )


def _get_docstring(name: BaseName) -> str:
    docstring = name.docstring(raw=True) or ""

    if getattr(name, "type", "") == "class" and isinstance(name, Name):
        for defined_name in name.defined_names():
            if defined_name.name == "__init__":
                init_docstring = _get_docstring(defined_name)
                if init_docstring and init_docstring not in docstring:
                    docstring = "\n\n".join(filter(None, [docstring, init_docstring]))
                break

    return docstring


def _strip_signature_prelude(text: str) -> str:
    if not text:
        return ""

    lines = []
    seen_content = False
    for line in text.splitlines():
        stripped = line.strip()
        if not seen_content and re.match(r"^[A-Za-z_][\w.]*\([^)]*\)(?:\s*->.*)?$", stripped):
            continue
        if stripped:
            seen_content = True
        lines.append(line)

    return "\n".join(lines).strip()


def _parse_doc_payload(name: BaseName) -> dict:
    raw = (_get_docstring(name) or "").strip()
    cleaned = _strip_signature_prelude(raw)
    summary = ""
    parameters = []
    returns = ""

    if cleaned:
        try:
            parsed = docstring_parser.parse(cleaned)
            summary_parts = []
            if parsed.short_description:
                summary_parts.append(parsed.short_description.strip())
            if parsed.long_description:
                summary_parts.append(parsed.long_description.strip())
            summary = "\n\n".join(part for part in summary_parts if part)
            parameters = [
                {
                    "name": (param.arg_name or "").strip(),
                    "label": (
                        f"{(param.arg_name or '').strip()}: {param.type_name}"
                        if param.arg_name and param.type_name
                        else (param.arg_name or "").strip()
                    ),
                    "documentation": (param.description or "").strip(),
                }
                for param in parsed.params
                if param.arg_name or param.description
            ]
            returns = (
                (parsed.returns.description or "").strip()
                if parsed.returns and parsed.returns.description
                else ""
            )
        except Exception:
            summary = cleaned
    elif raw:
        summary = raw

    return {
        "raw": raw,
        "summary": summary,
        "parameters": parameters,
        "returns": returns,
    }


def _signatures_for_name(name: BaseName):
    try:
        signatures = name.get_signatures()
    except Exception:
        signatures = []

    if signatures:
        return signatures

    if getattr(name, "type", "") == "class" and isinstance(name, Name):
        try:
            defined_names = name.defined_names()
        except Exception:
            defined_names = []

        for defined_name in defined_names:
            if defined_name.name != "__init__":
                continue
            try:
                signatures = defined_name.get_signatures()
            except Exception:
                signatures = []
            if signatures:
                return signatures

    return []


def _completion_signatures(completion):
    signatures = _signatures_for_name(completion)
    if signatures:
        return signatures

    try:
        inferred_names = completion.infer()
    except Exception:
        inferred_names = []

    for inferred_name in inferred_names:
        signatures = _signatures_for_name(inferred_name)
        if signatures:
            return signatures

    return []


def _map_completion_item(completion) -> dict:
    signatures = [_map_signature(signature) for signature in _completion_signatures(completion)[:2]]
    return {
        "label": completion.name_with_symbols,
        "name": completion.name,
        "kind": completion.type or "text",
        "detail": (completion.description or "").strip(),
        "moduleName": completion.module_name or "",
        "fullName": completion.full_name or "",
        "callable": bool(signatures),
        "signatures": signatures,
    }


def _map_signature(signature: Signature) -> dict:
    doc_payload = _parse_doc_payload(signature)
    parameter_docs = {
        (parameter.get("name") or "").lstrip("*"): parameter.get("documentation") or ""
        for parameter in doc_payload.get("parameters") or []
    }

    mapped_parameters = []
    for parameter in signature.params:
        label = parameter.to_string()
        normalized_name = label.split(":", 1)[0].split("=", 1)[0].strip().lstrip("*")
        # The real calling convention (POSITIONAL_ONLY / VAR_POSITIONAL / ...),
        # the source of truth for whether an argument may be passed by keyword.
        # The slash marker is not reliably present in the params list. Jedi
        # exposes this as the ParamName.kind property (an inspect.Parameter kind).
        try:
            kind = parameter.kind.name
        except Exception:
            kind = ""
        mapped_parameters.append(
            {
                "name": normalized_name,
                "label": label,
                "kind": kind,
                "documentation": parameter_docs.get(normalized_name, ""),
            }
        )

    active_index = getattr(signature, "index", None)
    return {
        "label": signature.to_string(),
        "documentation": doc_payload,
        "parameters": mapped_parameters,
        "activeParameter": active_index if active_index is not None else 0,
    }


def _name_signature(name: BaseName) -> str:
    try:
        signatures = name.get_signatures()
    except Exception:
        signatures = []

    if signatures:
        return signatures[0].to_string()

    description = (name.description or "").strip()
    if description.startswith("def ") or description.startswith("class "):
        return description

    rendered = (name.docstring() or "").strip()
    first_line = rendered.splitlines()[0].strip() if rendered else ""
    return first_line


def _script_for_payload(payload: dict):
    project = _build_project(payload.get("extraSysPath") or [])
    return jedi.Script(
        code=payload.get("code") or "",
        path=payload.get("path") or None,
        project=project,
    )


def _complete(payload: dict) -> dict:
    script = _script_for_payload(payload)
    completions = script.complete(int(payload["line"]), int(payload["column"]))
    return {"items": [_map_completion_item(completion) for completion in completions]}


def _get_signatures(payload: dict) -> dict:
    script = _script_for_payload(payload)
    signatures = script.get_signatures(int(payload["line"]), int(payload["column"]))
    if not signatures:
        return {"signatures": [], "activeSignature": 0, "activeParameter": 0}

    active_parameter = signatures[0].index if signatures[0].index is not None else 0
    return {
        "signatures": [_map_signature(signature) for signature in signatures],
        "activeSignature": 0,
        "activeParameter": active_parameter,
    }


def _hover(payload: dict):
    script = _script_for_payload(payload)
    names = script.infer(int(payload["line"]), int(payload["column"]))
    if not names:
        names = script.goto(int(payload["line"]), int(payload["column"]), follow_imports=True)
    if not names:
        return None

    name = names[0]
    return {
        "label": name.name,
        "kind": name.type,
        "detail": (name.description or "").strip(),
        "fullName": name.full_name or "",
        "signature": _name_signature(name),
        "documentation": _parse_doc_payload(name),
    }


def __pycollab_handle_request(action: str, payload_json: str) -> str:
    payload = json.loads(payload_json)

    if action == "complete":
        result = _complete(payload)
    elif action == "signatures":
        result = _get_signatures(payload)
    elif action == "hover":
        result = _hover(payload)
    else:
        raise ValueError(f"Unsupported analyzer action: {action}")

    return json.dumps(result)
`;function d(e,t={}){self.postMessage({type:e,...t})}function f(e){let t=/* @__PURE__ */ new WeakSet;return JSON.stringify(e,(e,n)=>{if(typeof n==`object`&&n){if(t.has(n))return`[Circular]`;t.add(n)}return n})}function p(e){if(!e)return`Unknown analyzer error.`;if(typeof e==`string`)return e;if(e.message){if(typeof e.message==`string`)return e.message;try{return f(e.message)}catch{return String(e.message)}}try{return f(e)}catch{return String(e)}}function m(e){return!e||typeof e!=`object`?``:typeof e.code==`string`?e.code.toUpperCase():``}function h(e){return!e||typeof e!=`object`?null:typeof e.errno==`number`?e.errno:null}function g(e){let t=p(e);return typeof t==`string`?t.toUpperCase():``}function _(e){return String(e||``).trim().toLowerCase()}function v(e,t=self.location.href){return new URL(String(e||``),t).toString()}function y(e){let t=g(e);return t.includes(`NO KNOWN PACKAGE`)||t.includes(`NO SUCH PACKAGE`)}function b(e){let t=h(e);if(t===17||t===20||m(e)===`EEXIST`)return!0;let n=g(e);return n.includes(`EEXIST`)||n.includes(`FILE EXISTS`)}function x(e){let t=h(e);if(t===2||t===44||m(e)===`ENOENT`)return!0;let n=g(e);return n.includes(`ENOENT`)||n.includes(`NO SUCH FILE`)}function S(t){try{e.FS.mkdir(t)}catch(e){if(!b(e))throw e}}function C(e){let t=e.split(`/`).filter(Boolean),n=``;for(let e=0;e<t.length-1;e+=1)n+=`/${t[e]}`,S(n)}function w(e){let t=String(e||``).replace(/\\/g,`/`).trim();if(!t)throw Error(`Project file name cannot be empty.`);if(t.startsWith(`/`)||t.includes(`\0`))throw Error(`Unsafe project file path: ${e}`);let n=[];for(let r of t.split(`/`))if(r&&r!==`.`){if(r===`..`)throw Error(`Unsafe project file path: ${e}`);n.push(r)}if(!n.length)throw Error(`Invalid project file path: ${e}`);return n.join(`/`)}function T(e){return`/workspace/${e}`}function E(t){try{e.FS.unlink(t)}catch(e){if(!x(e))throw e}}async function D(e){r=/* @__PURE__ */ new Map;let t=new URL(`pyodide-lock.json`,e).toString();try{let e=await fetch(t);if(!e.ok)return;let n=(await e.json())?.packages;if(!n||typeof n!=`object`)return;for(let[e,t]of Object.entries(n)){let n=_(e);if(!n)continue;r.has(n)||r.set(n,n);let i=Array.isArray(t?.imports)?t.imports:[];for(let e of i){let t=_(e);t&&!r.has(t)&&r.set(t,n)}}}catch(e){console.warn(`[python-intelligence] Failed to load pyodide lockfile from ${t}.`,e)}}function O(e){let t=/* @__PURE__ */ new Set;for(let n of e){let e=n.projectPath.split(`/`),r=e[e.length-1];if(r.endsWith(`.py`)){let n=r.slice(0,-3).toLowerCase();n&&n!==`__init__`&&t.add(n),n===`__init__`&&e.length>1&&t.add(e[e.length-2].toLowerCase())}e.length>1&&t.add(e[0].toLowerCase())}return t}async function k(t){let n=t.map(e=>({name:e.projectPath,content:e.content||``}));e.globals.set(`__pycollab_intelligence_files_json`,JSON.stringify(n));try{let t=await e.runPythonAsync(`
import ast
import json
import re
import sys

files = json.loads(__pycollab_intelligence_files_json)
stdlib = set(getattr(sys, "stdlib_module_names", []))
imports = set()

# A file being typed almost always has a syntax error somewhere (a trailing
# 'numpy.', a half-written line). ast.parse would then yield nothing, so the
# packages that file imports would never get installed. This line regex runs
# as a fallback so a half-written file still advertises its dependencies.
import_re = re.compile(r"^[ \\t]*(?:import[ \\t]+([\\w.]+)|from[ \\t]+([\\w.]+)[ \\t]+import)", re.M)

for item in files:
    source = item.get("content") or ""
    filename = item.get("name") or "<file>"

    parsed = None
    try:
        parsed = ast.parse(source, filename=filename)
    except SyntaxError:
        parsed = None

    if parsed is not None:
        for node in ast.walk(parsed):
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
    else:
        for match in import_re.finditer(source):
            module = match.group(1) or match.group(2) or ""
            root = module.split(".", 1)[0]
            if root:
                imports.add(root)

json.dumps(sorted(name for name in imports if name and name not in stdlib))
    `);return JSON.parse(t)}finally{e.globals.delete(`__pycollab_intelligence_files_json`)}}function A(e){let t=_(e);return t?r.get(t)||s.get(t)||t:``}async function j(t){let n=O(t),r=await k(t);for(let t of r){let r=_(t);if(!r||n.has(r)||l.has(r))continue;let i=A(r);if(i&&!l.has(i))try{await e.loadPackage(i)}catch(e){y(e)||console.warn(`[python-intelligence] Failed to load package '${i}'.`,e)}}}async function M(t){if(n)return;let r=v(t.endsWith(`/`)?t:`${t}/`),i=`/tmp/pycollab-intelligence-wheels`;S(`/tmp`),S(i);let o=[];for(let t of c){let n=v(t,r),a=await fetch(n);if(!a.ok)throw Error(`Failed to fetch analyzer wheel '${t}' (${a.status}).`);let s=`${i}/${t}`;e.FS.writeFile(s,new Uint8Array(await a.arrayBuffer())),o.push(s)}e.globals.set(`__pycollab_intelligence_wheel_paths_json`,JSON.stringify(o));try{await e.runPythonAsync(`
import json
import importlib
import os
import sysconfig
import zipfile

wheel_paths = json.loads(__pycollab_intelligence_wheel_paths_json)
site_packages = sysconfig.get_paths().get("purelib") or sysconfig.get_paths().get("platlib")
if not site_packages:
    raise RuntimeError("Could not determine site-packages path for analyzer wheels.")

os.makedirs(site_packages, exist_ok=True)
for wheel_path in wheel_paths:
    with zipfile.ZipFile(wheel_path) as archive:
        archive.extractall(site_packages)

importlib.invalidate_caches()
    `)}finally{e.globals.delete(`__pycollab_intelligence_wheel_paths_json`);for(let e of o)E(e)}a=JSON.parse(await e.runPythonAsync(`
import json
import os
import pybricks

json.dumps(os.path.dirname(os.path.dirname(pybricks.__file__)))
    `)),await e.runPythonAsync(u),n=!0}async function N(n){if(t={pyodideBaseUrl:String(n?.pyodide_base_url||``).trim(),allowedPackages:Array.isArray(n?.allowed_packages)?n.allowed_packages:[],assetBaseUrl:String(n?.asset_base_url||``).trim()},!t.pyodideBaseUrl)throw Error(`Missing pyodide_base_url runtime config.`);if(!t.assetBaseUrl)throw Error(`Missing analyzer asset base URL.`);let r=v(t.pyodideBaseUrl.endsWith(`/`)?t.pyodideBaseUrl:`${t.pyodideBaseUrl}/`);self.loadPyodide||importScripts(v(`pyodide.js`,r)),e=await self.loadPyodide({indexURL:r}),await D(r),S(`/workspace`),await M(t.assetBaseUrl)}function P(e){return(Array.isArray(e)?e:[]).map(e=>({projectPath:w(e?.name||``),content:typeof e?.content==`string`?e.content:``}))}async function F(t,n){let r=P(t),a=new Map(r.map(e=>[e.projectPath,e.content]));for(let e of i.keys())a.has(e)||E(T(e));for(let t of r){if(i.get(t.projectPath)===t.content)continue;let n=T(t.projectPath);C(n),e.FS.writeFile(n,t.content,{encoding:`utf8`})}i=a,o=n?`pybricks`:`normal`,await j(r)}async function I(t,r){if(!e||!n)throw Error(`Python analyzer is not ready.`);e.globals.set(`__pycollab_intelligence_action`,t),e.globals.set(`__pycollab_intelligence_payload_json`,JSON.stringify(r));try{let t=await e.runPythonAsync(`__pycollab_handle_request(__pycollab_intelligence_action, __pycollab_intelligence_payload_json)`);return JSON.parse(t)}finally{e.globals.delete(`__pycollab_intelligence_action`),e.globals.delete(`__pycollab_intelligence_payload_json`)}}function L(e){let t=w(e.path||``),n=Number.parseInt(e.line,10),r=Number.parseInt(e.column,10);return{code:typeof e.code==`string`?e.code:``,path:T(t),line:Number.isInteger(n)?n:1,column:Number.isInteger(r)?r:0,extraSysPath:e.isPybricksProject&&a?[a]:[]}}self.onmessage=async e=>{let t=e.data||{};try{if(t.type===`BOOT`){await N(t.config||{}),d(`READY`);return}if(t.type===`SYNC_PROJECT`){await F(t.files||[],!!t.isPybricksProject),d(`RESPONSE`,{requestId:t.requestId,ok:!0,result:{synced:!0,mode:o}});return}if(t.type===`COMPLETE`||t.type===`SIGNATURES`||t.type===`HOVER`){let e=await I(t.type===`COMPLETE`?`complete`:t.type===`SIGNATURES`?`signatures`:`hover`,L(t));d(`RESPONSE`,{requestId:t.requestId,ok:!0,result:e});return}t.type===`DISPOSE`&&close()}catch(e){if(t.type===`BOOT`){d(`BOOT_ERROR`,{ok:!1,error:p(e),info:`boot failed`,requestId:t.requestId});return}d(`RESPONSE`,{requestId:t.requestId,ok:!1,error:p(e)})}}})();