import * as fs from "node:fs/promises";
import * as path from "node:path";
import { parseDocument } from "yaml";

export type ScriptLanguage = "bash" | "PowerShell" | "python";

type YamlMap = Record<string, unknown>;

/** The parts of a recipe or class that matter for resolving its script language. */
interface RecipeNode {
    scriptLanguage?: ScriptLanguage;
    inherit: string[];
    /** Enclosing multiPackage level, which Bob treats as an anonymous base class. */
    base?: RecipeNode;
}

interface BobFile {
    /** Root directory of the project or layer that contains the file. */
    layerRoot: string;
    kind: "recipe" | "class" | "other";
}

const PACKAGE_DIRS = new Map<string, BobFile["kind"]>([
    ["recipes", "recipe"],
    ["classes", "class"],
    ["aliases", "other"],
]);
const CONFIG_FILES = new Set(["config.yaml", "default.yaml"]);
const DEFAULT_LANGUAGE: ScriptLanguage = "bash";

function isScriptLanguage(value: unknown): value is ScriptLanguage {
    return value === "bash" || value === "PowerShell" || value === "python";
}

function isMap(value: unknown): value is YamlMap {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

function parentProject(layerRoot: string): string | undefined {
    const layersDir = path.dirname(layerRoot);
    return path.basename(layersDir) === "layers" && layersDir !== layerRoot ? path.dirname(layersDir) : undefined;
}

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

async function findProjectRoot(layerRoot: string): Promise<string> {
    const parent = parentProject(layerRoot);
    return parent !== undefined && (await isBobRoot(parent)) ? findProjectRoot(parent) : layerRoot;
}

/** Lists the root directories of all layers, those with the lowest precedence first and the project itself last. */
async function listLayerRoots(root: string): Promise<string[]> {
    let names: string[] = [];
    try {
        names = (await fs.readdir(path.join(root, "layers"))).sort();
    } catch {
        // The project has no layers.
    }

    const result: string[] = [];
    for (const name of names) {
        const layerRoot = path.join(root, "layers", name);
        if (await exists(layerRoot, "directory")) {
            result.push(...(await listLayerRoots(layerRoot)));
        }
    }
    result.push(root);
    return result;
}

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

class ClassLoader {
    private readonly classes = new Map<string, Promise<RecipeNode | undefined>>();

    constructor(private readonly layerRoots: string[]) {}

    get(name: string): Promise<RecipeNode | undefined> {
        let result = this.classes.get(name);
        if (!result) {
            result = this.load(name);
            this.classes.set(name, result);
        }
        return result;
    }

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

    const layerRoots = await listLayerRoots(await findProjectRoot(bobFile.layerRoot));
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
