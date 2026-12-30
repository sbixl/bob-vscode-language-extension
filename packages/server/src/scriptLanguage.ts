import * as fs from "node:fs/promises";
import * as path from "node:path";
import { parseDocument } from "yaml";

/** Values that Bob accepts for scriptLanguage. */
export type ScriptLanguage = "bash" | "PowerShell" | "python";

type YamlMap = Record<string, unknown>;

/** The parts of a recipe or class that matter for resolving its script language. */
interface RecipeNode {
    scriptLanguage?: ScriptLanguage;
    inherit: string[];
    /** Enclosing multiPackage level, which Bob treats as an anonymous base class. */
    base?: RecipeNode;
}

/** Location and role of a YAML file in a Bob project. */
interface BobFile {
    /** Root directory of the project or layer that contains the file. */
    layerRoot: string;
    kind: "recipe" | "class" | "other";
}

/** Directories of a project or layer that contain Bob files, and the kind of these files. */
const PACKAGE_DIRS = new Map<string, BobFile["kind"]>([
    ["recipes", "recipe"],
    ["classes", "class"],
    ["aliases", "other"],
]);
/** Bob files that are located directly in the root directory of a project or layer. */
const CONFIG_FILES = new Set(["config.yaml", "default.yaml"]);
/** Used by Bob if config.yaml does not set scriptLanguage. */
const DEFAULT_LANGUAGE: ScriptLanguage = "bash";

function isScriptLanguage(value: unknown): value is ScriptLanguage {
    return value === "bash" || value === "PowerShell" || value === "python";
}

function isMap(value: unknown): value is YamlMap {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns the strings of a YAML list. Anything else is ignored. */
function stringList(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

async function exists(target: string, type: "file" | "directory"): Promise<boolean> {
    try {
        const stat = await fs.stat(target);
        return type === "file" ? stat.isFile() : stat.isDirectory();
    } catch {
        return false;
    }
}

/** Reads a YAML mapping. Missing or unusable files yield an empty mapping, syntax errors are tolerated. */
async function readYamlMap(file: string): Promise<YamlMap> {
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
async function locateBobFile(file: string): Promise<BobFile | undefined> {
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

/** Extracts the parts of a recipe, class or multiPackage entry that are relevant for the script language. */
function toNode(value: YamlMap, base?: RecipeNode): RecipeNode {
    return {
        scriptLanguage: isScriptLanguage(value.scriptLanguage) ? value.scriptLanguage : undefined,
        inherit: stringList(value.inherit),
        base,
    };
}

/** Expands (nested) multiPackages into the nodes of the actual packages. */
function collectPackages(value: YamlMap, base?: RecipeNode): RecipeNode[] {
    const node = toNode(value, base);
    if (!isMap(value.multiPackage)) {
        return [node];
    }
    return Object.values(value.multiPackage).flatMap((child) => collectPackages(isMap(child) ? child : {}, node));
}

/** Loads classes by name from all layers and caches them, so that each class is represented by a single node. */
class ClassLoader {
    private readonly classes = new Map<string, Promise<RecipeNode | undefined>>();

    constructor(private readonly layerRoots: string[]) {}

    /** Returns the class with the given name, e.g. "foo::bar" for classes/foo/bar.yaml, or undefined if it does not exist. */
    get(name: string): Promise<RecipeNode | undefined> {
        let result = this.classes.get(name);
        if (!result) {
            result = this.load(name);
            this.classes.set(name, result);
        }
        return result;
    }

    /** Bob rejects classes that are defined by more than one layer. That's why the order of the layers does not matter. */
    private async load(name: string): Promise<RecipeNode | undefined> {
        for (const layerRoot of this.layerRoots) {
            const file = path.join(layerRoot, "classes", ...name.split("::")) + ".yaml";
            if (await exists(file, "file")) {
                return toNode(await readYamlMap(file));
            }
        }
        return undefined;
    }
}

/**
 * Resolves the script language like Bob does: classes are ordered depth first, each one is visited once, and the
 * last one that sets scriptLanguage wins. The recipe itself has the highest precedence.
 *
 * @param prepend Classes from inheritPrepend, which are inherited before those of the recipe.
 * @param append Classes from inheritAppend, which are inherited after those of the recipe.
 * @returns undefined if neither the recipe nor its classes set a language.
 */
async function resolveNode(node: RecipeNode, classes: ClassLoader, prepend: string[], append: string[]): Promise<ScriptLanguage | undefined> {
    if (node.scriptLanguage) {
        return node.scriptLanguage;
    }

    const visited = new Set<RecipeNode>([node]);
    let language: ScriptLanguage | undefined;

    const visit = async (current: RecipeNode | undefined): Promise<void> => {
        if (!current || visited.has(current)) {
            return;
        }
        visited.add(current);
        await visitParents(current);
        language = current.scriptLanguage ?? language;
    };
    const visitClasses = async (names: string[]): Promise<void> => {
        for (const name of names) {
            await visit(await classes.get(name));
        }
    };
    const visitParents = async (current: RecipeNode): Promise<void> => {
        await visit(current.base);
        if (current === node) {
            await visitClasses(prepend);
        }
        await visitClasses(current.inherit);
        if (current === node) {
            await visitClasses(append);
        }
    };

    await visitParents(node);
    return language;
}

/**
 * Determines the language of the scripts without a language suffix in a Bob YAML file.
 *
 * @returns undefined if the file does not belong to a Bob project.
 */
export async function resolveScriptLanguage(file: string): Promise<ScriptLanguage | undefined> {
    const bobFile = await locateBobFile(file);
    if (!bobFile) {
        return undefined;
    }

    // Recipes use the default of their own layer, not the one of the project.
    const config = await readYamlMap(path.join(bobFile.layerRoot, "config.yaml"));
    const defaultLanguage = isScriptLanguage(config.scriptLanguage) ? config.scriptLanguage : DEFAULT_LANGUAGE;
    if (bobFile.kind === "other") {
        return defaultLanguage;
    }

    let layerRoots = await listLayerRoots(await findProjectRoot(bobFile.layerRoot));
    if (!layerRoots.includes(bobFile.layerRoot)) {
        // The project does not use this layer. Treat it as a project of its own.
        layerRoots = await listLayerRoots(bobFile.layerRoot);
    }
    const classes = new ClassLoader(layerRoots);
    const content = await readYamlMap(file);

    if (bobFile.kind === "class") {
        // The final language depends on the inheriting recipe. The class hierarchy is the best guess.
        return (await resolveNode(toNode(content), classes, [], [])) ?? defaultLanguage;
    }

    const configs = await Promise.all(layerRoots.map((root) => readYamlMap(path.join(root, "config.yaml"))));
    const prepend = configs.flatMap((layer) => stringList(layer.inheritPrepend));
    const append = configs.flatMap((layer) => stringList(layer.inheritAppend));
    const resolve = async (node: RecipeNode): Promise<ScriptLanguage> => (await resolveNode(node, classes, prepend, append)) ?? defaultLanguage;

    // A document has only one language. If its packages disagree, use the language of the top level.
    const languages = new Set(await Promise.all(collectPackages(content).map(resolve)));
    return languages.size === 1 ? [...languages][0] : resolve(toNode(content));
}
