import type { BobLayer } from './layer';
import type { BobClass } from './class';
import type { BobRecipe } from './recipe';

export interface BobProject {
    rootPath: string;

    configFilePath: string;
    defaultFilePath?: string;

    layers: BobLayer[];
    
    classes: BobClass[];
    recipes: BobRecipe[];
}