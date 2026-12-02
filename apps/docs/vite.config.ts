import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import mdx from "fumadocs-mdx/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import * as MdxConfig from "./source.config.ts";

function normalizeBase(raw: string | undefined): string {
  if (!raw || raw === "/") return "/";
  const trimmed = raw.replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}/` : "/";
}

export default defineConfig({
  base: normalizeBase(process.env.DOCS_BASE_PATH),
  resolve: {
    tsconfigPaths: true,
    alias: {
      "~": fileURLToPath(new URL("./app", import.meta.url)),
      "fumadocs-mdx:collections": fileURLToPath(new URL("./.source", import.meta.url)),
    },
  },
  plugins: [mdx(MdxConfig), tailwindcss(), reactRouter()],
});
