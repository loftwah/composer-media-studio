import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [tailwindcss()],
  build: {
    outDir: "public/creative",
    emptyOutDir: true,
    minify: true,
    lib: {
      entry: {
        home: "src/frontend/home.tsx",
        images: "src/frontend/images.tsx",
        "image-worker": "src/frontend/image-worker.ts",
      },
      formats: ["es"],
      fileName: (_, entry) => entry + ".js",
      cssFileName: "home",
    },
  },
});
