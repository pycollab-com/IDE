import { defineConfig } from "vite";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const crossOriginIsolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const blocklyMediaDir = fileURLToPath(new URL("./node_modules/blockly/media/", import.meta.url));

// Serve Blockly's media at /blockly-media/ in dev and emit it into the build,
// so both block editors load it from our own origin.
const blocklyMedia = () => ({
  name: "pycollab-blockly-media",
  configureServer(server) {
    server.middlewares.use("/blockly-media", (req, res, next) => {
      const name = decodeURIComponent((req.url || "").split("?")[0]).replace(/^\/+/, "");
      if (!readdirSync(blocklyMediaDir).includes(name)) return next();
      res.end(readFileSync(blocklyMediaDir + name));
    });
  },
  generateBundle() {
    for (const name of readdirSync(blocklyMediaDir)) {
      this.emitFile({ type: "asset", fileName: `blockly-media/${name}`, source: readFileSync(blocklyMediaDir + name) });
    }
  },
});

export default defineConfig({
  plugins: [blocklyMedia()],
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "react",
  },
  resolve: {
    dedupe: ["react", "react-dom", "@codemirror/autocomplete", "@codemirror/state", "@codemirror/view"],
  },
  server: {
    fs: {
      allow: [repoRoot],
    },
    port: 5173,
    headers: crossOriginIsolationHeaders,
  },
  preview: {
    headers: crossOriginIsolationHeaders,
  },
});
