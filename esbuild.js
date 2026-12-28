const esbuild = require("esbuild");

Promise.all([
    // Build the client extension
    esbuild.build({
        entryPoints: ["packages/client/src/extension.ts"],
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile: "packages/client/out/extension.js",
        external: ["vscode"],
        sourcemap: true,
    }),
    // Build the server extension
    esbuild.build({
        entryPoints: ["packages/server/src/server.ts"],
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile: "packages/server/out/server.js",
        sourcemap: true,
    }),
]).catch(() => process.exit(1));
