import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

// `vite build --mode demo` produces the static GitHub Pages demo: the server
// libs are bundled into the browser, node built-ins are aliased to stubs, and
// src/demo/shim.ts answers /api/* in-page (WebLLM / local Ollama / own key).
export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  const stub = (name: string) => path.resolve(__dirname, `src/demo/${name}`);
  return {
    plugins: [react()],
    base: demo ? "./" : "/",
    define: demo
      ? {
          "import.meta.env.VITE_DEMO": JSON.stringify("1"),
          "process.env.SAFETY_ID_SALT": JSON.stringify(""),
          "process.env.OPENAI_API_KEY": JSON.stringify(""),
          "process.env.OPENAI_TEXT_MODEL": JSON.stringify(""),
          "process.env.DEBUG_CUT": JSON.stringify(""),
          "process.env.DEBUG_PROMPT": JSON.stringify(""),
          "process.cwd": "(() => \"/\")",
        }
      : {},
    resolve: {
      // node:crypto is reachable from the library in every mode (DemoBar →
      // demo/engine → server/lib/providers → http.js); aliasing it to the
      // stub keeps `vite dev` from throwing at import time.
      alias: [
        { find: /^node:crypto$/, replacement: stub("node-stubs.ts") },
        ...(demo
        ? [
            { find: /^node:fs\/promises$/, replacement: stub("node-stubs.ts") },
            { find: /^node:fs$/, replacement: stub("node-stubs.ts") },
            { find: /^node:path$/, replacement: stub("node-stubs.ts") },
            { find: /^node:url$/, replacement: stub("node-stubs.ts") },
            { find: /^node:crypto$/, replacement: stub("node-stubs.ts") },
            { find: /server\/lib\/characters\.js$/, replacement: stub("lib-stubs.ts") },
            { find: /server\/lib\/drift\.js$/, replacement: stub("lib-stubs.ts") },
            { find: /^\.\/characters\.js$/, replacement: stub("lib-stubs.ts") },
            { find: /^\.\/drift\.js$/, replacement: stub("lib-stubs.ts") },
          ]
        : []),
      ],
    },
    build: demo ? { outDir: "dist-demo", chunkSizeWarningLimit: 4000 } : {},
    server: {
      port: 5173,
      proxy: {
        "/api": "http://localhost:3000",
      },
    },
  };
});
