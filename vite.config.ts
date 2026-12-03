import reactCompiler from "@acusti/vite-plugin-react-compiler";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [reactRouter(), reactCompiler()],
  resolve: {
    tsconfigPaths: true,
  },
  ssr: {
    noExternal: true,
    // unicode-properties opens its data.trie from disk at import time; when
    // Vite inlines it, the bundle looks for the asset in build/server/assets.
    external: ["better-sqlite3", "fontkit", "pdfkit", "unicode-properties"],
  },
});
