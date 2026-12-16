import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// The public demo must never carry a living twin (CLAUDE.md rule 5). Any
// character package whose consent.json is not relation "historical" is living;
// if a single one of its files reaches the module graph, the build fails.
// The living twin's files are gitignored but present on the subject's own
// machine, so a local `npm run build:demo` is exactly where this bites.
function livingTwinGuard(): Plugin {
  const root = path.resolve(__dirname, "characters");
  const living = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(root, d.name, "consent.json")))
    .filter((d) => {
      try {
        const consent = JSON.parse(readFileSync(path.join(root, d.name, "consent.json"), "utf8"));
        // Living, or a historical twin whose corpus is in copyright / local only
        // (the McLuhan twins): neither may reach the public bundle.
        const corpus = consent.corpus;
        const localCorpus = Boolean(corpus && (corpus.localOnly === true || (corpus.license && corpus.license !== "public-domain")));
        return consent.relation !== "historical" || localCorpus;
      } catch {
        return true; // unreadable consent: treat as living
      }
    })
    .map((d) => d.name);
  return {
    name: "living-twin-guard",
    apply: "build",
    generateBundle() {
      const leaked = [...this.getModuleIds()].filter((id) =>
        living.some((name) => id.replace(/\\/g, "/").includes(`/characters/${name}/`)),
      );
      if (leaked.length) this.error(`living or local-only twin files would ship in the public demo: ${leaked.length} module(s), e.g. ${path.basename(leaked[0])}`);
    },
  };
}

// `vite build --mode demo` produces the static GitHub Pages demo: the server
// libs are bundled into the browser, node built-ins are aliased to stubs, and
// src/demo/shim.ts answers /api/* in-page (WebLLM / local Ollama / own key).
export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  const stub = (name: string) => path.resolve(__dirname, `src/demo/${name}`);
  return {
    plugins: demo ? [react(), livingTwinGuard()] : [react()],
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
