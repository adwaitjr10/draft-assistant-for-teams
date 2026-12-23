import { build } from "esbuild";
import { copyFile, cp, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), "..");
const extensionOutput = join(rootDirectory, "dist", "extension");
const hostOutput = join(rootDirectory, "dist", "host");

await rm(extensionOutput, { recursive: true, force: true });
await mkdir(extensionOutput, { recursive: true });
await mkdir(hostOutput, { recursive: true });

const sharedOptions = { bundle: true, sourcemap: "linked", logLevel: "info" };

await build({
  ...sharedOptions,
  entryPoints: [join(rootDirectory, "extension", "content", "content-script.ts")],
  outfile: join(extensionOutput, "content", "content-script.js"),
  format: "iife",
  target: "chrome120",
});

await build({
  ...sharedOptions,
  entryPoints: [join(rootDirectory, "extension", "background", "service-worker.ts")],
  outfile: join(extensionOutput, "background", "service-worker.js"),
  format: "esm",
  target: "chrome120",
});

await build({
  ...sharedOptions,
  entryPoints: [join(rootDirectory, "host", "index.ts")],
  outfile: join(hostOutput, "index.mjs"),
  format: "esm",
  platform: "node",
  target: "node22",
});

await build({
  ...sharedOptions,
  entryPoints: [join(rootDirectory, "host", "workspace", "workspace-server.ts")],
  outfile: join(hostOutput, "workspace-server.mjs"),
  format: "esm",
  platform: "node",
  target: "node22",
  // The MCP SDK bundles CommonJS helpers that call require().
  banner: { js: "import { createRequire as createNodeRequire } from 'node:module'; const require = createNodeRequire(import.meta.url);" },
});

await build({
  ...sharedOptions,
  entryPoints: [join(rootDirectory, "extension", "options", "options.ts")],
  outfile: join(extensionOutput, "options", "options.js"),
  format: "iife",
  target: "chrome120",
});
await mkdir(join(extensionOutput, "options"), { recursive: true });
await copyFile(join(rootDirectory, "extension", "options", "options.html"), join(extensionOutput, "options", "options.html"));

await cp(join(rootDirectory, "extension", "icons"), join(extensionOutput, "icons"), { recursive: true });
await copyFile(join(rootDirectory, "extension", "manifest.json"), join(extensionOutput, "manifest.json"));

process.stderr.write(`Built extension into ${extensionOutput} and host into ${hostOutput}\n`);
