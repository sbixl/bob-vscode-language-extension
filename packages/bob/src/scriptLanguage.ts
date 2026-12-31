import * as path from "node:path";
import type { ScriptLanguage } from "./model/scriptLanguage";
import { exists, findLayerRoots, isMap, locateBobFile, readYamlMap, stringList, yamlFile, YamlMap } from "./project";

/** The parts of a recipe or class that matter for resolving its script language. */
interface RecipeNode {
    scriptLanguage?: ScriptLanguage;
    inherit: string[];
    /** Enclosing multiPackage level, which Bob treats as an anonymous base class. */
    base?: RecipeNode;
}

/** Used by Bob if config.yaml does not set scriptLanguage. */
const DEFAULT_LANGUAGE: ScriptLanguage = "bash";

function isScriptLanguage(value: unknown): value is ScriptLanguage {
    return value === "bash" || value === "PowerShell" || value === "python";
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
            const file = yamlFile(layerRoot, "classes", name);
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

    const layerRoots = await findLayerRoots(bobFile.layerRoot);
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
