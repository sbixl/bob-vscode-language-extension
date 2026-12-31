/** A name in a recipe or class that refers to another file, and its location in the document. */
export interface BobReference {
    /** Entries of "depends" refer to packages, entries of "inherit" to classes. */
    kind: "package" | "class";
    name: string;
    /** Offset of the first character. */
    start: number;
    /** Offset after the last character. */
    end: number;
}

/** Place where a package or class is defined. Line and character are zero-based. */
export interface BobDefinition {
    file: string;
    line: number;
    character: number;
}
