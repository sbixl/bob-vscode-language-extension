import * as fs from "node:fs/promises";
import * as path from "node:path";
import { parseDocument } from "yaml";
import type { BobFile } from "./model/file";

export type YamlMap = Record<string, unknown>;

/** Directories of a project or layer that contain Bob files, and the kind of these files. */
const PACKAGE_DIRS = new Map<string, BobFile["kind"]>([
    ["recipes", "recipe"],
    ["classes", "class"],
    ["aliases", "other"],
]);
/** Bob files that are located directly in the root directory of a project or layer. */
const CONFIG_FILES = new Set(["config.yaml", "default.yaml"]);

export function isMap(value: unknown): value is YamlMap {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns the strings of a YAML list. Anything else is ignored. */
export function stringList(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

export async function exists(target: string, type: "file" | "directory"): Promise<boolean> {
    try {
        const stat = await fs.stat(target);
        return type === "file" ? stat.isFile() : stat.isDirectory();
    } catch {
        return false;
    }
}

/** Returns the path of a recipe, class or alias, whose name contains "::" for each subdirectory. */
export function yamlFile(layerRoot: string, dir: string, name: string): string {
    return path.join(layerRoot, dir, ...name.split("::")) + ".yaml";
}

/** Lists all YAML files in a directory of a project or layer and its subdirectories. Like in Bob, hidden files are ignored. */
export async function listYamlFiles(layerRoot: string, dir: string): Promise<string[]> {
    try {
        const entries = await fs.readdir(path.join(layerRoot, dir), { recursive: true, withFileTypes: true });
        return entries
            .filter((entry) => !entry.isDirectory() && !entry.name.startsWith(".") && entry.name.endsWith(".yaml"))
            .map((entry) => path.join(entry.parentPath, entry.name))
            .sort();
    } catch {
        return [];
    }
}

/** Reads a YAML mapping. Missing or unusable files yield an empty mapping, syntax errors are tolerated. */
export async function readYamlMap(file: string): Promise<YamlMap> {
    try {
        const value: unknown = parseDocument(await fs.readFile(file, "utf8")).toJS();
        return isMap(value) ? value : {};
    } catch {
        return {};
    }
}

/**
 * A project has a "recipes" directory. That name alone is too generic, so one more Bob specific file or directory is
 * required. Layers may lack recipes and are recognized by their location in the "layers" directory of a project.
 */
async function isBobRoot(dir: string): Promise<boolean> {
    if (await exists(path.join(dir, "recipes"), "directory")) {
        const markers = await Promise.all([exists(path.join(dir, "config.yaml"), "file"), exists(path.join(dir, "default.yaml"), "file"), exists(path.join(dir, "classes"), "directory")]);
        if (markers.includes(true)) {
            return true;
        }
    }
    const parent = parentProject(dir);
    return parent !== undefined && isBobRoot(parent);
}

/** Returns the directory that contains the "layers" directory of a layer, or undefined if the path is not that of a layer. */
function parentProject(layerRoot: string): string | undefined {
    const layersDir = path.dirname(layerRoot);
    return path.basename(layersDir) === "layers" && layersDir !== layerRoot ? path.dirname(layersDir) : undefined;
}

/** Determines the role of a file from its path. Returns undefined if the file does not belong to a Bob project. */
export async function locateBobFile(file: string): Promise<BobFile | undefined> {
    const name = path.basename(file);
    // Bob ignores hidden files and other extensions.
    if (name.startsWith(".") || !name.endsWith(".yaml")) {
        return undefined;
    }

    const parent = path.dirname(file);
    if (CONFIG_FILES.has(name) && (await isBobRoot(parent))) {
        return { layerRoot: parent, kind: "other" };
    }

    for (let dir = parent; dir !== path.dirname(dir); dir = path.dirname(dir)) {
        const kind = PACKAGE_DIRS.get(path.basename(dir));
        if (kind && (await isBobRoot(path.dirname(dir)))) {
            return { layerRoot: path.dirname(dir), kind };
        }
    }
    return undefined;
}

/** Follows nested layers upwards to the root directory of the outermost project. */
async function findProjectRoot(layerRoot: string): Promise<string> {
    const parent = parentProject(layerRoot);
    return parent !== undefined && (await isBobRoot(parent)) ? findProjectRoot(parent) : layerRoot;
}

/** Returns the names of the layers in a config.yaml, whose entries are either names or SCM specifications with a name. */
function layerNames(config: YamlMap): string[] {
    const entries: unknown[] = Array.isArray(config.layers) ? config.layers : [];
    // Bob rejects path separators in names, too.
    return stringList(entries.map((entry) => (isMap(entry) ? entry.name : entry))).filter((name) => name && !/[\\/]/.test(name));
}

/** Evaluates the managedLayers policy of a project, which is enabled by default since Bob 0.25. */
function hasManagedLayers(config: YamlMap): boolean {
    if (isMap(config.policies) && typeof config.policies.managedLayers === "boolean") {
        return config.policies.managedLayers;
    }
    const [, major, minor] = /^(\d+)(?:\.(\d+))?/.exec(String(config.bobMinimumVersion)) ?? [];
    return Number(major) > 0 || Number(minor) >= 25;
}

/**
 * Lists the root directories of all layers that are configured in config.yaml. Like in Bob, sub-layers come before the
 * layer that names them and the project itself comes last. Layers that do not exist (yet) are skipped.
 *
 * With managed layers, all layers are located next to each other in the project. Otherwise they are nested. SCM backed
 * layers are only found if the project is built in its own directory.
 */
async function listLayerRoots(projectRoot: string): Promise<string[]> {
    const managed = hasManagedLayers(await readYamlMap(path.join(projectRoot, "config.yaml")));
    const visited = new Set<string>();
    const result: string[] = [];

    const visit = async (layerRoot: string): Promise<void> => {
        // Several layers may name the same sub-layer. Only the first occurrence counts.
        if (visited.has(layerRoot) || !(await exists(layerRoot, "directory"))) {
            return;
        }
        visited.add(layerRoot);
        const config = await readYamlMap(path.join(layerRoot, "config.yaml"));
        for (const name of layerNames(config)) {
            await visit(path.join(managed ? projectRoot : layerRoot, "layers", name));
        }
        result.push(layerRoot);
    };

    await visit(projectRoot);
    return result;
}

/** Lists the root directories of all layers whose recipes and classes are visible to the given layer, including itself. */
export async function findLayerRoots(layerRoot: string): Promise<string[]> {
    const layerRoots = await listLayerRoots(await findProjectRoot(layerRoot));
    // If the project does not use this layer, treat it as a project of its own.
    return layerRoots.includes(layerRoot) ? layerRoots : listLayerRoots(layerRoot);
}
