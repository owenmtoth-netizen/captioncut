import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `base: "./"` makes the production build work on any static host or sub-path,
// including GitHub Pages project sites.
export default defineConfig({
  base: "./",
  plugins: [react()],
  // During `npm run dev` or `npm run preview`, send /api requests to the
  // local YouTube server (`npm run server`). In production the server serves
  // the built app and the API from the same origin.
  server: {
    host: "0.0.0.0",
    port: 3000,
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
  },
});
