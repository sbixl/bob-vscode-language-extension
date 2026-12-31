const esbuild = require("esbuild");

const watch = process.argv.includes("--watch");

const builds = [
    // Build the client extension
    {
        entryPoints: ["packages/client/src/extension.ts"],
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile: "packages/client/out/extension.js",
        external: ["vscode"],
        sourcemap: true,
    },
    // Build the server extension
    {
        entryPoints: ["packages/server/src/server.ts"],
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile: "packages/server/out/server.js",
        sourcemap: true,
    },
];

async function run(options) {
    if (watch) {
        // Rebuilds on every change until the process is stopped.
        const context = await esbuild.context({ ...options, logLevel: "info" });
        await context.watch();
    } else {
        await esbuild.build(options);
    }
}

Promise.all(builds.map(run)).catch(() => process.exit(1));
