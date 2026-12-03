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
    external: ["better-sqlite3"],
  },
});
