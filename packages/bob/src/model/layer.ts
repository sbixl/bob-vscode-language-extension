/** A layer that adds recipes and classes to a project. */
export interface BobLayer {
    name: string;
    /** Root directory of the layer. */
    path: string;
    /** Whether Bob checks out the layer itself, because config.yaml specifies an SCM for it. */
    managed: boolean;
}
