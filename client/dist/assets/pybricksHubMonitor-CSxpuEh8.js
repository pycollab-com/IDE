import{a as e}from"./rolldown-runtime-BWaJ3C7D.js";import{n as t,t as n}from"./jsx-runtime-CkcEAIm1.js";import{t as r}from"./proxy-GOcsjEEq.js";import{t as i}from"./AnimatePresence-Dm5-9C0U.js";import{c as a,d as o,h as s,p as c}from"./auth-D7V9e-VM.js";import{Wt as l,Yt as u,bt as d,wt as f}from"./index-Mhtmmmel.js";import{O as p,T as m,a as h,c as g,l as _,o as v,s as y,w as ee,x as te,y as b}from"./dist-DbIR8KCi.js";var x=e(t(),1),S=n(),ne={usb:`wired`,serial:`wired`,bluetooth:`Bluetooth`};function re(){let[e,t]=(0,x.useState)(null),[n,r]=(0,x.useState)(``);(0,x.useEffect)(()=>o(e=>{t(e||null),r(``)}),[]);let i=e?.kind===`bluetooth`,f=!!e?.devices?.length,p=async t=>{try{await s(e.id,t)}catch(e){r(e.message||`Could not select device.`)}},m=async()=>{try{await a(e.id)}finally{t(null)}};return(0,S.jsxs)(u,{open:!!e,onClose:m,label:`Select a hub`,className:`panel modal-card pybricks-device-picker-modal`,children:[(0,S.jsxs)(`div`,{className:`modal-header`,children:[(0,S.jsxs)(`div`,{children:[(0,S.jsxs)(`div`,{className:`panel-title`,children:[`Select `,ne[e?.kind]||``,` hub`]}),(0,S.jsx)(`p`,{className:`modal-subtitle muted`,children:f?`Choose the hub to connect.`:i?`Keep the hub awake and discoverable while the IDE scans nearby devices.`:`Plug in the hub with a USB cable and keep this picker open.`})]}),(0,S.jsx)(`button`,{type:`button`,className:`btn-ghost modal-close`,onClick:m,"aria-label":`Close`,children:(0,S.jsx)(l,{size:18})})]}),f?(0,S.jsx)(`div`,{className:`pybricks-device-list`,children:e.devices.map(e=>(0,S.jsxs)(`button`,{className:`project-type-option pybricks-device-option`,onClick:()=>p(e.id),children:[(0,S.jsx)(`span`,{className:`project-type-option-title`,children:e.name}),(0,S.jsx)(`span`,{className:`project-type-option-copy pybricks-device-detail`,children:e.detail})]},e.id))}):(0,S.jsxs)(`div`,{className:`pybricks-device-empty`,children:[(0,S.jsx)(d,{size:18}),(0,S.jsx)(`span`,{children:i?`Searching for available hubs. If macOS blocks Bluetooth access, open Bluetooth settings and allow PyCollab IDE.`:`Searching for available hubs…`})]}),n&&(0,S.jsx)(`div`,{className:`alert alert-error`,children:n}),(0,S.jsxs)(`div`,{className:`pybricks-device-actions`,children:[i&&!f?(0,S.jsx)(`button`,{className:`btn btn-ghost`,onClick:async()=>{let e=await c();e?.ok||r(e?.error||`Could not open Bluetooth settings.`)},children:`Open Bluetooth Settings`}):null,(0,S.jsx)(`button`,{className:`btn btn-ghost`,onClick:m,children:`Cancel`})]})]})}function ie({open:e,onClose:t,title:n=`Search`,placeholder:a=`Type to search…`,query:o=``,onQueryChange:s,items:c=[],emptyText:l=`No matching results.`,footerHint:u=`Use arrow keys and Enter to select`}){let[d,p]=(0,x.useState)(0);return(0,x.useEffect)(()=>{e&&p(0)},[e,o,c.length]),(0,x.useEffect)(()=>{if(!e)return;let n=e=>{e.key===`Escape`?(e.preventDefault(),t()):e.key===`ArrowDown`?(e.preventDefault(),p(e=>Math.min(e+1,Math.max(c.length-1,0)))):e.key===`ArrowUp`?(e.preventDefault(),p(e=>Math.max(e-1,0))):e.key===`Enter`&&c.length>0&&(e.preventDefault(),c[d]?.onSelect?.(),t())};return window.addEventListener(`keydown`,n),()=>window.removeEventListener(`keydown`,n)},[e,c,d,t]),(0,S.jsx)(i,{children:e&&(0,S.jsx)(r.div,{className:`commandk-overlay`,onClick:e=>{e.target===e.currentTarget&&t()},initial:{opacity:0},animate:{opacity:1},exit:{opacity:0},children:(0,S.jsxs)(r.div,{className:`commandk-modal`,role:`dialog`,"aria-modal":`true`,"aria-label":n,initial:{opacity:0,y:12,scale:.98},animate:{opacity:1,y:0,scale:1},exit:{opacity:0,y:8,scale:.98},transition:{duration:.16,ease:`easeOut`},children:[(0,S.jsxs)(`div`,{className:`commandk-searchbar`,children:[(0,S.jsx)(f,{size:16}),(0,S.jsx)(`input`,{className:`commandk-input`,value:o,onChange:e=>s?.(e.target.value),placeholder:a,autoFocus:!0}),(0,S.jsx)(`span`,{className:`commandk-esc`,children:`Esc`})]}),(0,S.jsxs)(`div`,{className:`commandk-results`,role:`listbox`,"aria-label":n,children:[c.length===0&&(0,S.jsx)(`div`,{className:`commandk-empty`,children:l}),c.map((e,n)=>(0,S.jsxs)(`button`,{className:`commandk-item ${n===d?`active`:``}`,onMouseEnter:()=>p(n),onClick:()=>{e.onSelect?.(),t()},type:`button`,children:[(0,S.jsxs)(`div`,{className:`commandk-item-main`,children:[e.icon&&(0,S.jsx)(`span`,{className:`commandk-item-icon`,children:e.icon}),(0,S.jsxs)(`div`,{className:`commandk-item-text`,children:[(0,S.jsx)(`div`,{className:`commandk-item-title`,children:e.title}),e.subtitle&&(0,S.jsx)(`div`,{className:`commandk-item-subtitle`,children:e.subtitle})]})]}),e.badge&&(0,S.jsx)(`span`,{className:`chip chip-muted`,children:e.badge})]},e.key))]}),(0,S.jsx)(`div`,{className:`commandk-footer`,children:u})]})})})}function C(e){return String(e||``).replace(/\/+$/,``)}function w(e,t,n){for(let n of t)if(n)try{return new URL(e,n).toString()}catch{}return n}function ae(e=``){return w(`/runtime/pyodide-config`,[C(e),typeof window<`u`?window.location.origin:``,typeof document<`u`?document.baseURI:``,typeof self<`u`&&self.location?.href||``],`/runtime/pyodide-config`)}function oe(){return w(`/vendor/python-intelligence/`,[typeof window<`u`?window.location.origin:``,typeof document<`u`?document.baseURI:``,typeof self<`u`&&self.location?.href||``],`/vendor/python-intelligence/`)}function se(e){return(Array.isArray(e)?e:[]).filter(e=>typeof e?.name==`string`).map(e=>({id:e.id??e.name,name:e.name,content:typeof e.content==`string`?e.content:``}))}function ce(e,t,n){if(!n||!t.length)return e;let r=t.find(e=>e.name===n);return r?e.map(e=>e.name===n?{...e,content:r.content}:e):e}function le(e,t){if(e===t)return!0;if(!Array.isArray(e)||!Array.isArray(t)||e.length!==t.length)return!1;for(let n=0;n<e.length;n+=1){let r=e[n],i=t[n];if(!r||!i||r.id!==i.id||r.name!==i.name||r.content!==i.content)return!1}return!0}var ue=class{constructor({runtimeApiBase:e=``}={}){this.runtimeApiBase=e,this.worker=null,this.bootPromise=null,this.ready=!1,this.requestId=0,this.pendingRequests=new Map,this.requestChain=Promise.resolve(),this.syncedProjectSnapshot=[],this.syncedProjectMode=`normal`}async _fetchRuntimeConfig(){let e=await fetch(ae(this.runtimeApiBase),{method:`GET`,credentials:`omit`});if(!e.ok)throw Error(`Runtime config request failed (${e.status}).`);let t=e.clone();try{return await e.json()}catch(n){let r=await t.text().catch(()=>``),i=r?` Body: ${r}`:``;throw Error(`Runtime config request failed (${e.status}) with invalid JSON: ${n instanceof Error?n.message:String(n)}.${i}`)}}_spawnWorker(){this.worker&&(this.worker.removeEventListener(`message`,this._handleWorkerMessage),this.worker.terminate()),this.worker=new Worker(new URL(`/assets/pythonIntelligence.worker-Cyz1vYK3.js`,``+import.meta.url)),this.worker.addEventListener(`message`,this._handleWorkerMessage),this.ready=!1}_handleWorkerMessage=e=>{let t=e.data||{};if(t.type===`READY`){this.ready=!0;return}if(t.type!==`RESPONSE`)return;let n=this.pendingRequests.get(t.requestId);n&&(this.pendingRequests.delete(t.requestId),t.ok?n.resolve(t.result):n.reject(Error(t.error||`Analyzer request failed.`)))};_request(e,t={}){if(!this.worker)return Promise.reject(Error(`Analyzer worker is not running.`));let n=++this.requestId,r=()=>new Promise((r,i)=>{this.pendingRequests.set(n,{resolve:r,reject:i});try{this.worker.postMessage({type:e,requestId:n,...t})}catch(e){this.pendingRequests.delete(n),i(e)}}),i=this.requestChain.then(r,r);return this.requestChain=i.catch(()=>{}),i}async init(){if(!this.ready){if(this.bootPromise)await this.bootPromise;else{this.bootPromise=(async()=>{let e=await this._fetchRuntimeConfig();this._spawnWorker();let t=new Promise((e,t)=>{let n=globalThis.setTimeout(()=>{t(Error(`Timed out while booting Python intelligence worker.`))},45e3),r=i=>{let a=i.data||{};a.type===`READY`?(globalThis.clearTimeout(n),this.worker?.removeEventListener(`message`,r),e()):(a.type===`BOOT_ERROR`||a.type===`RESPONSE`&&!a.ok)&&(globalThis.clearTimeout(n),this.worker?.removeEventListener(`message`,r),t(Error(a.error||`Python intelligence worker failed to initialize.`)))};this.worker?.addEventListener(`message`,r)});this.worker.postMessage({type:`BOOT`,config:{...e,asset_base_url:oe()}}),await t,this.ready=!0})();try{await this.bootPromise}finally{this.bootPromise=null}}}}async ensureProjectSynced({files:e,activePath:t=``,isPybricksProject:n}){await this.init();let r=ce(se(e),this.syncedProjectSnapshot,t),i=n?`pybricks`:`normal`;le(this.syncedProjectSnapshot,r)&&this.syncedProjectMode===i||(await this._request(`SYNC_PROJECT`,{files:r,isPybricksProject:n}),this.syncedProjectSnapshot=r,this.syncedProjectMode=i)}async complete({files:e,path:t,code:n,line:r,column:i,isPybricksProject:a}){return await this.ensureProjectSynced({files:e,activePath:t,isPybricksProject:a}),this._request(`COMPLETE`,{path:t,code:n,line:r,column:i,isPybricksProject:a})}async getSignatures({files:e,path:t,code:n,line:r,column:i,isPybricksProject:a}){return await this.ensureProjectSynced({files:e,activePath:t,isPybricksProject:a}),this._request(`SIGNATURES`,{path:t,code:n,line:r,column:i,isPybricksProject:a})}async getHover({files:e,path:t,code:n,line:r,column:i,isPybricksProject:a}){return await this.ensureProjectSynced({files:e,activePath:t,isPybricksProject:a}),this._request(`HOVER`,{path:t,code:n,line:r,column:i,isPybricksProject:a})}dispose(){for(let e of this.pendingRequests.values())e.reject(Error(`Python intelligence worker disposed.`));if(this.pendingRequests.clear(),this.worker){try{this.worker.postMessage({type:`DISPOSE`})}catch{}this.worker.removeEventListener(`message`,this._handleWorkerMessage),this.worker.terminate(),this.worker=null}this.ready=!1,this.bootPromise=null,this.requestChain=Promise.resolve(),this.syncedProjectSnapshot=[],this.syncedProjectMode=`normal`}},de=Object.freeze([{label:`for`,detail:`snippet`,type:`keyword`,boost:-15,template:"for ${item} in ${iterable}:\n    ${}"},{label:`def`,detail:`snippet`,type:`keyword`,boost:-15,template:"def ${name}(${params}):\n    ${}"},{label:`class`,detail:`snippet`,type:`keyword`,boost:-15,template:`class \${Name}:
    def __init__(self):
        \${}`},{label:`while`,detail:`snippet`,type:`keyword`,boost:-15,template:"while ${condition}:\n    ${}"},{label:`ifmain`,detail:`snippet`,type:`keyword`,boost:-15,template:`if __name__ == "__main__":
    \${}`},{label:`try`,detail:`snippet`,type:`keyword`,boost:-15,template:`try:
    \${}
except \${Exception} as \${error}:
    pass`}]);function T(e,t=``){if(t.endsWith(`=`))return`property`;switch(e){case`module`:case`namespace`:return`module`;case`class`:return`class`;case`function`:return`function`;case`property`:return`property`;case`param`:return`variable`;case`keyword`:return`keyword`;case`statement`:case`instance`:return`variable`;default:return`variable`}}function E(e,t=``){if(t.endsWith(`=`))return-10;switch(e){case`param`:return 50;case`statement`:case`instance`:return 40;case`property`:return 25;case`function`:return 20;case`class`:return 15;case`keyword`:return-5;case`module`:case`namespace`:return 0;default:return 5}}function fe(e,t,n){let r=String(e?.name||e?.label||``);if(!r||!String(t||``).startsWith(`_`)&&r.startsWith(`_`))return!0;let i=String(e?.fullName||``);return!!(n&&(i.startsWith(`typing.`)||i.startsWith(`enum.`)||r===`mro`&&i.startsWith(`builtins.type.`)))}var pe=4,me=Object.freeze({POSITIONAL_ONLY:`positional_only`,POSITIONAL_OR_KEYWORD:`normal`,VAR_POSITIONAL:`var_positional`,KEYWORD_ONLY:`keyword_only`,VAR_KEYWORD:`var_keyword`});function D(e){let t=Array.isArray(e)?e:[],n=t.findIndex(e=>String(e?.label||``).trim()===`/`),r=!1,i=[];return t.forEach((e,t)=>{let a=String(e?.label||e?.name||``).trim();if(a===`/`)return;if(a===`*`){r=!0;return}let o=a.split(`:`,1)[0].split(`=`,1)[0].trim(),s=(o.match(/^\*+/)||[``])[0].length,c=o.replace(/^\*+/,``).trim();if(!c||c===`self`||c===`cls`)return;let l=me[e?.kind],u;u=l||(s===2?`var_keyword`:s===1?`var_positional`:n!==-1&&t<n?`positional_only`:r?`keyword_only`:`normal`),u===`var_positional`&&(r=!0),i.push({name:c,kind:u,hasDefault:a.includes(`=`)})}),i}function he(e){return e.filter(e=>e.kind!==`var_keyword`)}function O(e){return e.kind===`normal`||e.kind===`keyword_only`}function k(e){return O(e)?`${e.name}=\${}`:"${}"}function A(e,t){return t.length?`${e}(${t.map(k).join(`, `)})`:`${e}()`}function j(e){let t=e.name,n=he(D(e.signatures?.[0]?.parameters)),r=n.filter(e=>!e.hasDefault),i=n.filter(e=>e.hasDefault).slice(0,pe),a=[];for(let e=0;e<=i.length;e+=1){let o=[...r,...i.slice(0,e)];(o.length||!n.length)&&a.push({included:o,label:`${t}(${o.map(e=>e.name).join(`, `)})`,template:A(t,o),addedOptional:e})}return a.length?a:[{included:[],label:`${t}()`,template:`${t}()`,addedOptional:0}]}function M(e,t){let n=t.signatures?.[0]?.label||``;return n?n.startsWith(e)?n.slice(e.length):n:t.detail||``}function N(e,{importOrDef:t,importContext:n=``}={}){let r=e.label||e.name||``;if(!r||n===`from-import`&&(e.name===`*`||r===`*`))return[];if(e.callable&&e.name&&!t){let t=E(e.kind,e.name),n=T(e.kind,e.name);return j(e).map((r,i)=>({label:r.label,filterText:e.name,type:n,boost:t-i,template:r.template}))}let i={label:r,filterText:e.name||r,detail:M(r,e),type:T(e.kind,r),boost:E(e.kind,r)};return n&&(i.apply=e.name||r),[i]}function P(e){let t=String(e||``),n=[],r=0,i=0;for(let e=0;e<t.length;e+=1){let a=t[e];a===`(`||a===`[`||a===`{`?r+=1:a===`)`||a===`]`||a===`}`?--r:a===`,`&&r===0&&(n.push(t.slice(i,e)),i=e+1)}n.push(t.slice(i));let a=[];for(let e of n){let t=e.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)/);t&&a.push(t[1])}return a}function F(e,t=[]){let n=new Set(t);return D(e).filter(e=>O(e)&&!n.has(e.name)).map((e,t)=>({label:`${e.name}=`,detail:`argument`,type:`property`,boost:80-t,template:`${e.name}=\${}`}))}function I(e){let t=new Set;return e.filter(e=>!e?.label||t.has(e.label)?!1:(t.add(e.label),!0))}function L({items:e,typedPrefix:t=``,isPybricksProject:n=!1,importOrDef:r=!1,importContext:i=``,allowSnippets:a=!1}){let o=(Array.isArray(e)?e:[]).filter(e=>!fe(e,t,n)).flatMap(e=>N(e,{importOrDef:r,importContext:i}));return I([...a?de:[],...o])}var R=/[A-Za-z0-9_]/;function z(e,t){let n=e.lineAt(t);return{line:n.number,column:t-n.from}}function B(e,t){let n=e?.currentFile||null;return n?.name?.endsWith(`.py`)?{files:(e.files||[]).map(e=>e.id===n.id?{...e,content:typeof t==`string`?t:e.content||``}:{...e,content:typeof e.content==`string`?e.content:``}),path:n.name,code:typeof t==`string`?t:n.content||``,isPybricksProject:!!e.isPybricksProject}:null}function V(e,t){let n=e.lineAt(t);return n.text.slice(0,t-n.from)}function ge(e,t){let n=V(e,t);return!!(/^\s*(?:from\s+[\w.]+\s+import|import)\s+[^#]*$/.test(n)||/^\s*(?:class|def)\s+[\w.]*$/.test(n))}function _e(e,t){let n=V(e,t);return/^\s*from\s+[\w.]+\s+import\s+[^#]*$/.test(n)?`from-import`:/^\s*import\s+[^#]*$/.test(n)?`import`:``}function ve(e){let{template:t,...n}=e;return t?g(t,n):n}function ye(e,t){let n=e.lineAt(t),r=n.text,i=t-n.from,a=i,o=r[i]||``,s=i>0?r[i-1]:``;if(R.test(o))a=i+1;else if(R.test(s))--i,a=i+1;else return null;for(;i>0&&R.test(r[i-1]);)--i;for(;a<r.length&&R.test(r[a]);)a+=1;return{from:n.from+i,to:n.from+a}}function H(e,t,n,r=``){if(!n)return;let i=document.createElement(`div`);if(i.className=r||`cm-python-intelligence-section`,t){let e=document.createElement(`div`);e.className=`cm-python-intelligence-heading`,e.textContent=t,i.appendChild(e)}let a=document.createElement(`div`);a.className=`cm-python-intelligence-body`,a.textContent=n,i.appendChild(a),e.appendChild(i)}function be(e,t,n=-1){if(!Array.isArray(t)||!t.length)return;let r=document.createElement(`div`);r.className=`cm-python-intelligence-section`;let i=document.createElement(`div`);i.className=`cm-python-intelligence-heading`,i.textContent=`Parameters`,r.appendChild(i),t.forEach((e,t)=>{let i=document.createElement(`div`);i.className=`cm-python-intelligence-parameter-row${t===n?` is-active`:``}`;let a=document.createElement(`div`);if(a.className=`cm-python-intelligence-parameter-label`,a.textContent=e.label||e.name||`parameter`,i.appendChild(a),e.documentation){let t=document.createElement(`div`);t.className=`cm-python-intelligence-parameter-doc`,t.textContent=e.documentation,i.appendChild(t)}r.appendChild(i)}),e.appendChild(r)}function xe(e,t,n=-1,r=[]){t&&(H(e,null,t.summary||``,`cm-python-intelligence-section summary`),be(e,Array.isArray(r)&&r.length?r:Array.isArray(t.parameters)?t.parameters:[],n),H(e,`Returns`,t.returns||``))}function Se(e,t,n){let r=document.createElement(`div`);if(r.className=`cm-python-intelligence-signature`,!n){r.textContent=t||``,e.appendChild(r);return}let i=t.indexOf(n);if(i===-1){r.textContent=t||``,e.appendChild(r);return}r.append(document.createTextNode(t.slice(0,i)));let a=document.createElement(`span`);a.className=`cm-python-intelligence-signature-active`,a.textContent=n,r.appendChild(a),r.append(document.createTextNode(t.slice(i+n.length))),e.appendChild(r)}function Ce(e){let t=document.createElement(`div`);t.className=`cm-python-intelligence-tooltip cm-python-intelligence-signature-tooltip`;let n=e?.signatures?.[e.activeSignature||0];if(!n)return t;let r=Math.max(0,n.activeParameter??e.activeParameter??0),i=n.parameters?.[r]||null;Se(t,n.label||``,i?.label||``);let a=String(i?.documentation||``).trim();return a&&H(t,null,a.split(`
`)[0],`cm-python-intelligence-section summary`),t}function we(e){let t=document.createElement(`div`);if(t.className=`cm-python-intelligence-tooltip cm-python-intelligence-hover-tooltip`,e?.signature){let n=document.createElement(`div`);n.className=`cm-python-intelligence-signature`,n.textContent=e.signature,t.appendChild(n)}return xe(t,e?.documentation||null),t}function Te(e){let t=null;return e.changes.iterChanges((e,n,r,i,a)=>{if(t)return;let o=a.toString().match(/[.(,]/);o&&(t=o[0])}),t}function Ee(e){let t=e.state.doc.lineAt(e.state.selection.main.head);return/^\s*(?:async\s+)?(?:def|class)\b/.test(t.text)}function De(e){return e.docChanged&&e.transactions.some(e=>e.isUserEvent(`input`))}function U(e){if(e.hasFocus)return!0;let t=e.dom.ownerDocument?.activeElement;return!!(t&&e.dom.contains(t))}function Oe(e){return e.docChanged&&(De(e)||U(e.view))}function ke(e,t){let n=Math.max(0,t-2e3),r=e.sliceString(n,t),i=0,a=null,o=null;for(let e=r.length-1;e>=0;--e){let t=r[e];if(t===`)`||t===`]`||t===`}`)i+=1;else if(t===`(`||t===`[`||t===`{`){if(i===0){t===`(`&&(o=e);break}--i}else t===`,`&&i===0&&a===null&&(a=e+1)}if(o===null)return{inCall:!1};a===null&&(a=o+1);let s=r.slice(a);return{inCall:!0,callOpenPos:n+o,keywordPosition:!s.includes(`=`)}}function Ae(e,t){return async n=>{let r=B(t(),n.state.doc.toString());if(!r)return null;let i=n.state.doc,a=n.pos,o=n.matchBefore(/[A-Za-z_]\w*/),s=i.sliceString(Math.max(0,a-1),a)===`.`;if(!n.explicit&&!o&&!s)return null;let c=s?a:o?o.from:a,{line:l,column:u}=z(i,a),d=ke(i,a),f=d.inCall&&d.keywordPosition,p,m=null;try{[p,m]=await Promise.all([e.complete({files:r.files,path:r.path,code:r.code,line:l,column:u,isPybricksProject:r.isPybricksProject}),f?e.getSignatures({files:r.files,path:r.path,code:r.code,line:l,column:u,isPybricksProject:r.isPybricksProject}):Promise.resolve(null)])}catch{return null}let h=[];if(f){let e=m?.signatures?.[m.activeSignature||0];if(e?.parameters?.length){let t=P(i.sliceString(d.callOpenPos+1,a));h=F(e.parameters,t)}}let g=_e(i,a),_=!!g||ge(i,a),v=[...h,...L({items:p?.items,typedPrefix:o?.text||``,isPybricksProject:r.isPybricksProject,importOrDef:_,importContext:g,allowSnippets:!s&&!d.inCall&&!_})].map(ve);return v.length?{from:c,options:v,validFor:/^\w*$/}:null}}function je(e,t){return ee(async(n,r)=>{let i=B(t(),n.state.doc.toString());if(!i)return null;let a=ye(n.state.doc,r);if(!a)return null;let{line:o,column:s}=z(n.state.doc,r);try{let t=await e.getHover({files:i.files,path:i.path,code:i.code,line:o,column:s,isPybricksProject:i.isPybricksProject});return!t?.signature&&!t?.documentation?.summary&&!t?.documentation?.raw?null:{pos:a.from,end:a.to,above:!0,create(){return{dom:we(t)}}}}catch{return null}})}function Me(e,t){class n{constructor(e){this.view=e,this.timeoutId=null,this.repositionFrame=null,this.requestId=0,this.renderedCursorPos=null,this.host=e.dom.parentElement||e.dom,globalThis.getComputedStyle(this.host).position===`static`&&(this.host.style.position=`relative`),this.tooltipLayer=document.createElement(`div`),this.tooltipLayer.className=`cm-python-intelligence-floating-layer`,this.tooltipLayer.style.display=`none`,this.tooltipLayer.style.position=`absolute`,this.tooltipLayer.style.zIndex=`40`,this.host.appendChild(this.tooltipLayer),this.schedule()}update(e){if(e.view.composing)this.hide();else if(y(e.state)===`active`)this.hide();else if((e.viewportChanged||e.geometryChanged)&&this.scheduleReposition(),e.docChanged||e.selectionSet||e.focusChanged){if(!U(e.view)){this.hide();return}this.schedule()}}schedule(){this.timeoutId!==null&&globalThis.clearTimeout(this.timeoutId),this.timeoutId=globalThis.setTimeout(()=>{this.timeoutId=null,this.query()},90)}scheduleReposition(){this.repositionFrame===null&&(this.repositionFrame=globalThis.requestAnimationFrame(()=>{this.repositionFrame=null,this.positionTooltip()}))}hide(){this.requestId+=1,this.renderedCursorPos=null,this.tooltipLayer.replaceChildren(),this.tooltipLayer.style.display=`none`}positionTooltip(){if(this.renderedCursorPos==null||!this.tooltipLayer.firstChild)return;let e=this.view.coordsAtPos(this.renderedCursorPos);if(!e){this.hide();return}let t=this.host.getBoundingClientRect();this.tooltipLayer.style.display=`block`;let n=this.tooltipLayer.getBoundingClientRect(),r=e.left-t.left,i=e.top-t.top-n.height-10;i<8&&(i=e.bottom-t.top+10),r+n.width>t.width-8&&(r=Math.max(8,t.width-n.width-8)),this.tooltipLayer.style.left=`${Math.max(8,r)}px`,this.tooltipLayer.style.top=`${Math.max(8,i)}px`}async query(){if(this.view.composing||!U(this.view)||y(this.view.state)===`active`){this.hide();return}let n=this.view.state.selection.main;if(!n.empty){this.hide();return}let r=B(t(),this.view.state.doc.toString());if(!r){this.hide();return}let i=n.head,{line:a,column:o}=z(this.view.state.doc,i),s=++this.requestId;try{let t=await e.getSignatures({files:r.files,path:r.path,code:r.code,line:a,column:o,isPybricksProject:r.isPybricksProject});if(s!==this.requestId)return;if(y(this.view.state)===`active`||!t?.signatures?.length){this.hide();return}this.renderedCursorPos=i,this.tooltipLayer.replaceChildren(Ce(t)),this.positionTooltip()}catch{s===this.requestId&&this.hide()}}destroy(){this.requestId+=1,this.timeoutId!==null&&globalThis.clearTimeout(this.timeoutId),this.repositionFrame!==null&&globalThis.cancelAnimationFrame(this.repositionFrame),this.tooltipLayer.remove()}}return[te.fromClass(n)]}function Ne(){return p.highest(m.of([{key:`Tab`,run:h}]))}function Pe(){return b.updateListener.of(e=>{if(!Oe(e))return;let t=Te(e);t&&(t!==`(`&&t!==`,`||!Ee(e.view))&&queueMicrotask(()=>_(e.view))})}function Fe({files:e,currentFile:t,isPybricksProject:n,runtimeApiBase:r=``}){let i=(0,x.useRef)({files:e,currentFile:t,isPybricksProject:n});i.current={files:e,currentFile:t,isPybricksProject:n};let a=(0,x.useMemo)(()=>new ue({runtimeApiBase:r}),[r]);return(0,x.useEffect)(()=>()=>a.dispose(),[a]),{extensions:(0,x.useMemo)(()=>{let e=()=>i.current;return[b.domEventHandlers({focus:()=>{a.init().catch(()=>{})}}),Ne(),v({override:[Ae(a,e)],activateOnTyping:!0,maxRenderedOptions:16}),Pe(),je(a,e),...Me(a,e)]},[a])}}var W=`PYCOLLAB_HUB:`,G={"Prime Hub":{hubClass:`PrimeHub`,ports:[`A`,`B`,`C`,`D`,`E`,`F`],batteryMinMv:6e3,batteryMaxMv:8400,genericPorts:!0},"Inventor Hub":{hubClass:`InventorHub`,ports:[`A`,`B`,`C`,`D`,`E`,`F`],batteryMinMv:6e3,batteryMaxMv:8400,genericPorts:!0},"Essential Hub":{hubClass:`EssentialHub`,ports:[`A`,`B`],batteryMinMv:6e3,batteryMaxMv:8400,genericPorts:!0},"Technic Hub":{hubClass:`TechnicHub`,ports:[`A`,`B`,`C`,`D`],batteryMinMv:5400,batteryMaxMv:9e3,genericPorts:!0},"City Hub":{hubClass:`CityHub`,ports:[`A`,`B`],batteryMinMv:3600,batteryMaxMv:6e3,genericPorts:!0},"Move Hub":{hubClass:`MoveHub`,ports:[`A`,`B`,`C`,`D`],batteryMinMv:5400,batteryMaxMv:9e3,genericPorts:!1}},K=G[`Prime Hub`],q={1:`DC Motor`,2:`DC Motor`,5:`Touch Sensor`,6:`Large Motor`,7:`XL Motor`,8:`Lights`,37:`Color & Distance Sensor`,38:`Interactive Motor`,46:`Technic L Motor`,47:`Technic XL Motor`,48:`SPIKE M Motor`,49:`SPIKE L Motor`,61:`Color Sensor`,62:`Ultrasonic Sensor`,63:`Force Sensor`,64:`Color Light Matrix`,65:`SPIKE S Motor`,75:`Technic M Angular Motor`,76:`Technic L Angular Motor`};function Ie(e,t){if(!Number.isFinite(e)||e<=0)return null;let n=G[t]||K,r=(e-n.batteryMinMv)/(n.batteryMaxMv-n.batteryMinMv);return Math.round(Math.min(1,Math.max(0,r))*100)}function Le(){return W}function J(e){return[...(G[e]||K).ports]}function Y(e){if(e==null||e===``)return null;let t=Number(e);return Number.isFinite(t)?t:null}function X(e){if(!e||e.kind===`empty`)return`empty`;let t=Number.isFinite(e.deviceId)?e.deviceId:`unknown`;return`${e.kind}:${t}`}function Re(e,t,n=new Map){let r=new Map((Array.isArray(e)?e:[]).map(e=>[e.port,e])),i=Array.isArray(t)?t:[],a=new Set(i.map(e=>e.port));for(let e of n.keys())a.has(e)||n.delete(e);return i.map(e=>{let t=r.get(e.port)||{port:e.port,kind:`empty`,device:``},i=X(t),a=X(e);if(i===a)return n.delete(e.port),e;let o=n.get(e.port),s=o?.identity===a?o.count+1:1;return s>=(a===`empty`?3:2)?(n.delete(e.port),e):(n.set(e.port,{identity:a,count:s}),t)})}function ze(e,t){let n=String(e||``).trim().split(`|`),r=Y(n[1]);if(!r||n[0]!==`B`&&n[0]!==`H`)return null;let i=new Map;n[0]===`H`&&n[2]&&n[2].split(`;`).forEach(e=>{let t=e.split(`,`),[n,r,a]=t,o=Y(a);if(!n||!r)return;let s={port:n,kind:`device`,deviceId:o,device:q[o]||(o?`Device ${o}`:`Connected device`)};if(r===`E`)i.set(n,{port:n,kind:`empty`,device:``});else if(r===`M`)i.set(n,{...s,kind:`motor`,motorClass:`encoded`,device:q[o]||`Motor`,angle:Y(t[3]),speed:Y(t[4])});else if(r===`P`)i.set(n,{...s,kind:`motor`,motorClass:`dc`,device:`DC Motor`,angle:null,speed:null});else if(r===`C`){let e=Y(t[8]);i.set(n,{...s,kind:`color`,device:q[o]||`Color Sensor`,color:t[3]||`NONE`,hsv:[Y(t[4]),Y(t[5]),Y(t[6])],reflection:Y(t[7]),distance:e!==null&&e>=0?e:null,ambient:Y(t[9])})}else r===`D`?i.set(n,{...s,kind:`distance`,device:q[o]||`Distance Sensor`,distance:Y(t[3])}):r===`F`?i.set(n,{...s,kind:`force`,device:q[o]||`Force Sensor`,force:Y(t[3]),pressed:t[4]===`1`}):i.set(n,s)});let a=J(t).map(e=>i.get(e)||{port:e,kind:`empty`,device:``}),{motion:o,buttons:s}=Z(n[3]);return{batteryVoltage:r,ports:a,motion:o,buttons:s}}function Z(e){let t=null,n=[];return e&&e.split(`;`).forEach(e=>{let r=e.split(`,`);r[0]===`I`?t={up:r[1]||null,tilt:[Y(r[2]),Y(r[3])],heading:Y(r[4]),acceleration:[Y(r[5]),Y(r[6]),Y(r[7])],angularVelocity:[Y(r[8]),Y(r[9]),Y(r[10])],stationary:r[11]===`1`}:r[0]===`BTN`&&(n=r[1]?r[1].split(`+`).filter(Boolean):[])}),{motion:t,buttons:n}}function Be(e){let t=G[e]||K;return`from pybricks.hubs import ${t.hubClass};hub=${t.hubClass}();print(${JSON.stringify(`${W}B|`)}+str(hub.battery.voltage()))\r`}function Q(){return`def read_hub_sensors():
    out = []
    try:
        up = str(hub.imu.up()).rsplit(".", 1)[-1]
        pitch, roll = hub.imu.tilt()
        ax, ay, az = hub.imu.acceleration()
        gx, gy, gz = hub.imu.angular_velocity()
        out.append("I," + up + "," + str(pitch) + "," + str(roll) + "," + str(round(hub.imu.heading())) + "," + str(round(ax)) + "," + str(round(ay)) + "," + str(round(az)) + "," + str(round(gx)) + "," + str(round(gy)) + "," + str(round(gz)) + "," + ("1" if hub.imu.stationary() else "0"))
    except Exception:
        pass
    try:
        pressed = hub.buttons.pressed()
        out.append("BTN," + "+".join(str(b).rsplit(".", 1)[-1] for b in pressed))
    except Exception:
        pass
    return ";".join(out)`}function $(){return`try:
    from pybricks.tools import read_input_byte
    can_interrupt = True
except ImportError:
    read_input_byte = lambda: None
    can_interrupt = False

command_colors = {"RED": Color.RED, "ORANGE": Color.ORANGE, "YELLOW": Color.YELLOW, "GREEN": Color.GREEN, "CYAN": Color.CYAN, "BLUE": Color.BLUE, "VIOLET": Color.VIOLET, "MAGENTA": Color.MAGENTA, "WHITE": Color.WHITE}
command_tunes = {"up": ["C4/8", "E4/8", "G4/8", "C5/8"], "down": ["C5/8", "G4/8", "E4/8", "C4/8"], "tada": ["G4/8", "G4/8", "G4/8", "C5/4"]}
command_buffer = ""

def command_motor(name):
    entry = devices.get(name)
    if entry and (hasattr(entry[1], "run") or hasattr(entry[1], "dc")):
        return entry[1]
    return None

def run_light(parts):
    if len(parts) >= 2 and parts[1] == "off":
        hub.light.off()
    elif len(parts) >= 3 and parts[1] == "blink" and parts[2].upper() in command_colors:
        hub.light.blink(command_colors[parts[2].upper()], [400, 400])
    elif len(parts) >= 5 and parts[1] == "hsv":
        hub.light.on(Color(int(parts[2]), int(parts[3]), int(parts[4])))
    elif len(parts) >= 2 and parts[1].upper() in command_colors:
        hub.light.on(command_colors[parts[1].upper()])

def run_motor(parts):
    motor = command_motor(parts[1]) if len(parts) >= 3 else None
    if not motor:
        return
    verb = parts[2]
    if verb == "run" and len(parts) >= 4:
        value = int(parts[3])
        if hasattr(motor, "run"):
            motor.run(value)
        elif hasattr(motor, "dc"):
            motor.dc(min(100, max(-100, value)))
    elif verb == "stop" and hasattr(motor, "stop"):
        motor.stop()
    elif verb == "brake" and hasattr(motor, "brake"):
        motor.brake()
    elif verb == "hold" and hasattr(motor, "hold"):
        motor.hold()
    elif verb == "zero" and hasattr(motor, "reset_angle"):
        motor.reset_angle(0)
    elif verb == "angle" and len(parts) >= 5 and hasattr(motor, "run_angle"):
        motor.run_angle(int(parts[3]), int(parts[4]), wait=False)

def run_display(parts):
    if len(parts) >= 2 and parts[1] == "off":
        hub.display.off()
    elif len(parts) >= 3 and parts[1] == "icon" and hasattr(Icon, parts[2].upper()):
        hub.display.icon(getattr(Icon, parts[2].upper()))
    elif len(parts) >= 3 and parts[1] == "number":
        hub.display.number(int(parts[2]))
    elif len(parts) >= 3 and parts[1] == "char":
        hub.display.char(parts[2][:1])
    elif len(parts) >= 3 and parts[1] == "draw" and len(parts[2]) >= 25:
        data = parts[2]
        hub.display.icon([[int(data[r * 5 + c]) * 11 for c in range(5)] for r in range(5)])
    elif len(parts) >= 3 and parts[1] == "scroll" and parts[2]:
        delay = min(200, max(15, int(parts[3]))) if len(parts) >= 4 else 60
        loop = len(parts) >= 5 and parts[4] == "1" and can_interrupt
        seq = [0, 0, 0, 0, 0] + [ord(ch) - 48 for ch in parts[2][:240]] + [0, 0, 0, 0, 0]
        stop = False
        while not stop:
            i = 0
            while i + 5 <= len(seq):
                hub.display.icon([[99 if (seq[i + c] >> r) & 1 else 0 for c in range(5)] for r in range(5)])
                wait(delay)
                i += 1
                if read_input_byte() is not None:
                    stop = True
                    break
            if not loop:
                break
        hub.display.off()

def run_command(line):
    parts = line.split()
    if not parts:
        return
    if parts[0] == "light":
        run_light(parts)
    elif parts[0] == "motor":
        run_motor(parts)
    elif parts[0] == "display" and hasattr(hub, "display"):
        run_display(parts)
    elif parts[0] == "beep" and hasattr(hub, "speaker"):
        hub.speaker.beep(int(parts[1]), int(parts[2])) if len(parts) >= 3 else hub.speaker.beep()
    elif parts[0] == "volume" and hasattr(hub, "speaker") and len(parts) >= 2:
        hub.speaker.volume(int(parts[1]))
    elif parts[0] == "tune" and hasattr(hub, "speaker") and len(parts) >= 2 and parts[1] in command_tunes:
        hub.speaker.play_notes(command_tunes[parts[1]])
    elif parts[0] == "heading" and len(parts) >= 2 and parts[1] == "reset" and hasattr(hub, "imu"):
        hub.imu.reset_heading(0)
    elif parts[0] == "shutdown":
        hub.system.shutdown()

def poll_commands():
    global command_buffer
    while True:
        byte = read_input_byte()
        if byte is None:
            break
        if byte == 10 or byte == 13:
            if command_buffer:
                try:
                    run_command(command_buffer)
                except Exception:
                    pass
                command_buffer = ""
        else:
            command_buffer += chr(byte)`}function Ve(e){return`
from pybricks.iodevices import PUPDevice
from pybricks.parameters import Color, Icon, Port
from pybricks.pupdevices import ColorDistanceSensor, ColorSensor, DCMotor, ForceSensor, Motor, UltrasonicSensor
from pybricks.tools import wait

ports = (${e},)
devices = {}
dc_motor_ids = (1, 2)
encoded_motor_ids = (38, 46, 47, 48, 49, 65, 75, 76)

def color_name(value):
    return str(value).rsplit(".", 1)[-1]

def connect_device(port):
    generic = PUPDevice(port)
    device_id = generic.info().get("id", 0)
    if device_id in dc_motor_ids:
        return device_id, DCMotor(port)
    if device_id in encoded_motor_ids:
        return device_id, Motor(port)
    if device_id == 61:
        return device_id, ColorSensor(port)
    if device_id == 37:
        return device_id, ColorDistanceSensor(port)
    if device_id == 62:
        return device_id, UltrasonicSensor(port)
    if device_id == 63:
        return device_id, ForceSensor(port)
    return device_id, generic

def connected_record(name, port, device_id=0):
    try:
        if not device_id:
            device_id = PUPDevice(port).info().get("id", 0)
        if device_id in dc_motor_ids:
            return name + ",P," + str(device_id)
        if device_id in encoded_motor_ids:
            return name + ",M," + str(device_id) + ",,"
        return name + ",G," + str(device_id)
    except Exception:
        return name + ",E"

def read_device(name, port):
    device_id = 0
    try:
        device_id, device = devices.get(name) or connect_device(port)
        devices[name] = (device_id, device)
        if device_id in dc_motor_ids:
            return name + ",P," + str(device_id)
        if device_id in encoded_motor_ids:
            return name + ",M," + str(device_id) + "," + str(device.angle()) + "," + str(device.speed())
        if device_id in (37, 61):
            hsv = device.hsv()
            distance = device.distance() if device_id == 37 else -1
            return name + ",C," + str(device_id) + "," + color_name(device.color()) + "," + str(hsv.h) + "," + str(hsv.s) + "," + str(hsv.v) + "," + str(device.reflection()) + "," + str(distance) + "," + str(device.ambient())
        if device_id == 62:
            return name + ",D," + str(device_id) + "," + str(device.distance())
        if device_id == 63:
            return name + ",F," + str(device_id) + "," + str(device.force()) + "," + ("1" if device.pressed() else "0")
        return name + ",G," + str(device_id)
    except Exception:
        devices.pop(name, None)
        return connected_record(name, port, device_id)

${Q()}

${$()}

while True:
    poll_commands()
    readings = [read_device(name, port) for name, port in ports]
    print(${JSON.stringify(`${W}H|`)} + str(hub.battery.voltage()) + "|" + ";".join(readings) + "|" + read_hub_sensors())
    wait(250)
`.trim()}function He(e){return`
from pybricks.parameters import Color, Icon, Port
from pybricks.pupdevices import ColorDistanceSensor, ColorSensor, ForceSensor, Motor, UltrasonicSensor
from pybricks.tools import wait

ports = (${e},)
devices = {}

def color_name(value):
    return str(value).rsplit(".", 1)[-1]

def connect_device(name, port):
    if name in ("A", "D"):
        return "M", Motor(port)
    for kind, device_type in (("M", Motor), ("C", ColorSensor), ("C", ColorDistanceSensor), ("D", UltrasonicSensor), ("F", ForceSensor)):
        try:
            return kind, device_type(port)
        except Exception:
            pass
    return "E", None

def read_device(name, port):
    try:
        kind, device = devices.get(name) or connect_device(name, port)
        devices[name] = (kind, device)
        if kind == "M":
            return name + ",M,0," + str(device.angle()) + "," + str(device.speed())
        if kind == "C":
            hsv = device.hsv()
            distance = device.distance() if hasattr(device, "distance") else -1
            return name + ",C,0," + color_name(device.color()) + "," + str(hsv.h) + "," + str(hsv.s) + "," + str(hsv.v) + "," + str(device.reflection()) + "," + str(distance) + "," + str(device.ambient())
        if kind == "D":
            return name + ",D,0," + str(device.distance())
        if kind == "F":
            return name + ",F,0," + str(device.force()) + "," + ("1" if device.pressed() else "0")
    except Exception:
        devices.pop(name, None)
    return name + ",E"

${Q()}

${$()}

while True:
    poll_commands()
    readings = [read_device(name, port) for name, port in ports]
    print(${JSON.stringify(`${W}H|`)} + str(hub.battery.voltage()) + "|" + ";".join(readings) + "|" + read_hub_sensors())
    wait(250)
`.trim()}function Ue(e){let t=G[e]||K,n=t.ports.map(e=>`("${e}", Port.${e})`).join(`, `);return t.genericPorts?Ve(n):He(n)}export{J as a,Fe as c,Le as i,ie as l,Ue as n,ze as o,Ie as r,Re as s,Be as t,re as u};