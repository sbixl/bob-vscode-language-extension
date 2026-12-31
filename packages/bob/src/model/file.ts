/** Location and role of a YAML file in a Bob project. */
export interface BobFile {
    /** Root directory of the project or layer that contains the file. */
    layerRoot: string;
    kind: "recipe" | "class" | "other";
}
