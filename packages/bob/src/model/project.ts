import type { BobLayer } from "./layer";
import type { BobClass } from "./class";
import type { BobRecipe } from "./recipe";

/** A Bob project with everything that belongs to it. */
export interface BobProject {
    /** Directory that contains the "recipes" directory. */
    rootPath: string;

    /** Path of config.yaml. */
    configFilePath: string;
    /** Path of default.yaml, if the project has one. */
    defaultFilePath?: string;

    layers: BobLayer[];

    classes: BobClass[];
    recipes: BobRecipe[];
}
