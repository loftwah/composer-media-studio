import { build, defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  // Keep the current lazy chunk graph intact for open editing sessions.
  // Only the optional reveal downloads this self-contained encoder bundle.
  plugins: [tailwindcss(), {
    name: "local-reveal",
    apply: "build",
    async closeBundle() {
      await build({
        configFile: false,
        publicDir: false,
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        build: {
          outDir: "public/creative",
          emptyOutDir: false,
          minify: true,
          lib: { entry: "src/frontend/scan.tsx", formats: ["es"], fileName: () => "scan.js" },
        },
      });
    },
  }],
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
