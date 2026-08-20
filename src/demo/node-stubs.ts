// Browser stand-ins for the node built-ins the server libs import. Only the
// pure functions of those libs run in the demo; anything that would touch the
// filesystem throws.

export function noFs(): never {
  throw new Error("Filesystem is not available in the demo build");
}

// node:fs/promises
export const readFile = noFs;
export const writeFile = noFs;
export const mkdir = async () => undefined;
export const readdir = async () => [];
export const rename = noFs;

// node:path (POSIX-ish; only used to build strings that are never opened)
function normalize(parts: string[]): string {
  return parts.filter(Boolean).join("/").replace(/\/+/g, "/");
}
export const path = {
  join: (...parts: string[]) => normalize(parts),
  resolve: (...parts: string[]) => "/" + normalize(parts).replace(/^\//, ""),
  dirname: (p: string) => p.replace(/\/[^/]*$/, "") || "/",
  basename: (p: string) => p.split("/").pop() || "",
  extname: (p: string) => {
    const base = p.split("/").pop() || "";
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(dot) : "";
  },
  sep: "/",
};
export default path;

// node:url
export function fileURLToPath(url: string | URL): string {
  return String(url).replace(/^file:\/\//, "");
}

// node:crypto — only safetyIdentifier uses createHash, openai cloud path only.
export function createHash() {
  const chunks: string[] = [];
  return {
    update(text: string) {
      chunks.push(String(text));
      return this;
    },
    digest() {
      let h = 0;
      const all = chunks.join("");
      for (let i = 0; i < all.length; i++) h = (h * 31 + all.charCodeAt(i)) >>> 0;
      return h.toString(16);
    },
  };
}
