import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const rawBase = process.env.VITE_BASE_PATH ?? env.VITE_BASE_PATH ?? "";
  const clean = rawBase.trim().replace(/^\/+|\/+$/g, "");
  return {
    root: "web",
    envDir: "..",
    base: clean ? `/${clean}/` : "/",
    plugins: [react()],
    build: {
      outDir: "../dist-web",
      emptyOutDir: true,
    },
  };
});
