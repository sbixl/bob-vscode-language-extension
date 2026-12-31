import * as fs from "node:fs/promises";
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import type { BobDefinition, BobReference } from "./model/reference";
import { exists, findLayerRoots, listYamlFiles, locateBobFile, yamlFile } from "./project";

/** Names of packages and classes that Bob accepts, except for those with a leading dot, because Bob ignores hidden files. */
const VALID_NAME = /^[0-9A-Za-z_+-][0-9A-Za-z_.+-]*(?:::[0-9A-Za-z_+-][0-9A-Za-z_.+-]*)*$/;
/** Directories whose files define packages. */
const PACKAGE_DIRS = ["recipes", "aliases"];
/** Directories whose files provide tools. */
const TOOL_DIRS = ["recipes", "classes"];
/** Sections that list the tools used by a recipe or class. */
const TOOL_SECTIONS = ["checkoutTools", "checkoutToolsWeak", "buildTools", "buildToolsWeak", "packageTools", "packageToolsWeak"];

/**
 * Finds the entry of a "depends", "inherit" or tools section at the given offset of a recipe or class. Syntax errors in
 * the text are tolerated.
 */
export function findReference(text: string, offset: number): BobReference | undefined {
    return findInRecipe(parseDocument(text).contents, offset);
}

/** Searches the "depends", "inherit" and tools sections of a recipe and of its (nested) multiPackages. */
function findInRecipe(recipe: unknown, offset: number): BobReference | undefined {
    if (!isMap(recipe)) {
        return undefined;
    }
    const reference =
        findInDepends(recipe.get("depends", true), offset) ??
        findInInherit(recipe.get("inherit", true), offset) ??
        firstDefined(TOOL_SECTIONS, (section) => findInTools(recipe.get(section, true), offset));
    if (reference) {
        return reference;
    }
    const packages: unknown = recipe.get("multiPackage", true);
    return isMap(packages) ? firstDefined(packages.items, (item) => findInRecipe(item.value, offset)) : undefined;
}

/** Searches a list of dependencies. Entries are names or mappings with either a "name" or a nested "depends" list. */
function findInDepends(depends: unknown, offset: number): BobReference | undefined {
    if (!isSeq(depends)) {
        return undefined;
    }
    return firstDefined(depends.items, (item) => {
        const name: unknown = isMap(item) ? item.get("name", true) : item;
        return toReference("package", name, offset) ?? (isMap(item) ? findInDepends(item.get("depends", true), offset) : undefined);
    });
}

/** Searches a list of class names. */
function findInInherit(inherit: unknown, offset: number): BobReference | undefined {
    return isSeq(inherit) ? firstDefined(inherit.items, (item) => toReference("class", item, offset)) : undefined;
}

/** Searches a list of tools. Entries are names or mappings with a "name". */
function findInTools(tools: unknown, offset: number): BobReference | undefined {
    return isSeq(tools) ? firstDefined(tools.items, (item) => toReference("tool", isMap(item) ? item.get("name", true) : item, offset)) : undefined;
}

/** Converts a YAML node to a reference if it is a string that contains the given offset. */
function toReference(kind: BobReference["kind"], node: unknown, offset: number): BobReference | undefined {
    if (!isScalar(node) || typeof node.value !== "string" || !node.range) {
        return undefined;
    }
    const [start, end] = node.range;
    return start <= offset && offset <= end ? { kind, name: node.value, start, end } : undefined;
}

/** Returns the first result that is not undefined. */
function firstDefined<T, R>(items: T[], callback: (item: T) => R | undefined): R | undefined {
    for (const item of items) {
        const result = callback(item);
        if (result !== undefined) {
            return result;
        }
    }
    return undefined;
}

/**
 * Finds the places that define a package, class or tool.
 *
 * @param fromFile The recipe or class that contains the reference.
 * @returns All definitions. A tool may be provided by several recipes. For packages and classes Bob accepts only one
 * definition, but while editing there may be more. Empty if there is none, or if the name depends on variables.
 */
export async function findDefinitions(fromFile: string, { kind, name }: Pick<BobReference, "kind" | "name">): Promise<BobDefinition[]> {
    if (!VALID_NAME.test(name)) {
        return [];
    }
    const bobFile = await locateBobFile(fromFile);
    if (!bobFile || bobFile.kind === "other") {
        return [];
    }
    const layerRoots = await findLayerRoots(bobFile.layerRoot);
    switch (kind) {
        case "class":
            return findClass(layerRoots, name);
        case "tool":
            return findTool(layerRoots, name);
        default:
            return findPackage(layerRoots, name);
    }
}

/** Finds a class, e.g. "foo::bar" in classes/foo/bar.yaml. */
async function findClass(layerRoots: string[], name: string): Promise<BobDefinition[]> {
    const result: BobDefinition[] = [];
    for (const layerRoot of layerRoots) {
        const file = yamlFile(layerRoot, "classes", name);
        if (await exists(file, "file")) {
            result.push({ file, line: 0, character: 0 });
        }
    }
    return result;
}

/**
 * Finds the recipe or alias that defines a package, e.g. "foo::bar-baz" in recipes/foo/bar-baz.yaml or as multiPackage
 * "baz" in recipes/foo/bar.yaml.
 */
async function findPackage(layerRoots: string[], name: string): Promise<BobDefinition[]> {
    const result: BobDefinition[] = [];
    for (const layerRoot of layerRoots) {
        for (const dir of PACKAGE_DIRS) {
            for (const { recipe, suffix } of splitPackageName(name)) {
                const file = yamlFile(layerRoot, dir, recipe);
                const position = (await exists(file, "file")) && (await findSuffix(file, suffix));
                if (position) {
                    result.push({ file, ...position });
                }
            }
        }
    }
    return result;
}

/**
 * Finds all recipes and classes that provide a tool. Which one of them Bob uses depends on the path through the dependency
 * tree, because tools can be forwarded and replaced on the way.
 */
async function findTool(layerRoots: string[], name: string): Promise<BobDefinition[]> {
    const result: BobDefinition[] = [];
    for (const layerRoot of layerRoots) {
        for (const dir of TOOL_DIRS) {
            for (const file of await listYamlFiles(layerRoot, dir)) {
                result.push(...(await findProvidedTool(file, name)));
            }
        }
    }
    return result;
}

/** Finds a tool in the "provideTools" sections of a recipe or class, including those of its (nested) multiPackages. */
async function findProvidedTool(file: string, name: string): Promise<BobDefinition[]> {
    let text: string;
    try {
        text = await fs.readFile(file, "utf8");
    } catch {
        return [];
    }
    // Parsing is slow compared to reading. Skip the files that cannot match.
    if (!text.includes("provideTools") || !text.includes(name)) {
        return [];
    }

    const lineCounter = new LineCounter();
    const visit = (recipe: unknown): number[] => {
        if (!isMap(recipe)) {
            return [];
        }
        const tools: unknown = recipe.get("provideTools", true);
        const packages: unknown = recipe.get("multiPackage", true);
        const keys = isMap(tools) ? tools.items.map((item) => item.key) : [];
        return [
            ...keys.flatMap((key) => (isScalar(key) && String(key.value) === name && key.range ? [key.range[0]] : [])),
            ...(isMap(packages) ? packages.items.flatMap((item) => visit(item.value)) : []),
        ];
    };
    return visit(parseDocument(text, { lineCounter }).contents).map((offset) => ({ file, ...toPosition(lineCounter, offset) }));
}

/** Converts an offset to a zero-based position. */
function toPosition(lineCounter: LineCounter, offset: number): { line: number; character: number } {
    // LineCounter is one-based. It knows no lines if the file is empty.
    const { line, col } = lineCounter.linePos(offset);
    return { line: Math.max(line - 1, 0), character: Math.max(col - 1, 0) };
}

/** Lists all ways to split a package name into the name of a recipe and a multiPackage suffix, longest recipe name first. */
function splitPackageName(name: string): { recipe: string; suffix: string }[] {
    const result = [{ recipe: name, suffix: "" }];
    const baseStart = name.lastIndexOf(":") + 1;
    for (let i = name.lastIndexOf("-"); i > baseStart; i = name.lastIndexOf("-", i - 1)) {
        result.push({ recipe: name.slice(0, i), suffix: name.slice(i) });
    }
    return result;
}

/** Finds the package with the given suffix in a recipe or alias file. The suffix is empty or starts with "-". */
async function findSuffix(file: string, suffix: string): Promise<{ line: number; character: number } | undefined> {
    const lineCounter = new LineCounter();
    let contents: unknown;
    try {
        contents = parseDocument(await fs.readFile(file, "utf8"), { lineCounter }).contents;
    } catch {
        return undefined;
    }

    /** Returns the offset of the package. Like in Bob, only the innermost level of nested multiPackages defines packages. */
    const visit = (value: unknown, valueSuffix: string, offset: number): number | undefined => {
        const packages: unknown = isMap(value) ? value.get("multiPackage", true) : undefined;
        if (!isMap(packages)) {
            return valueSuffix === suffix ? offset : undefined;
        }
        return firstDefined(packages.items, ({ key, value: child }) => {
            if (!isScalar(key)) {
                return undefined;
            }
            const childName = String(key.value ?? "");
            return visit(child, childName ? `${valueSuffix}-${childName}` : valueSuffix, key.range?.[0] ?? offset);
        });
    };

    const offset = visit(contents, "", 0);
    return offset === undefined ? undefined : toPosition(lineCounter, offset);
}
