// Bundles all *.test.ts files and runs them with the test runner of Node.js.
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const outdir = path.join(__dirname, "dist", "test");

async function main() {
    // Remove bundles of tests that no longer exist.
    fs.rmSync(outdir, { recursive: true, force: true });
    const result = await esbuild.build({
        absWorkingDir: __dirname,
        entryPoints: ["packages/*/src/**/*.test.ts"],
        bundle: true,
        platform: "node",
        format: "cjs",
        outdir,
        outbase: "packages",
        sourcemap: true,
        metafile: true,
    });
    const files = Object.keys(result.metafile.outputs)
        .filter((file) => file.endsWith(".test.js"))
        .map((file) => path.join(__dirname, file));
    if (files.length === 0) {
        throw new Error("No tests found.");
    }
    process.exitCode = spawnSync(process.execPath, ["--enable-source-maps", "--test", ...files], { stdio: "inherit" }).status ?? 1;
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
