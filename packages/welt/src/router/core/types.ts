export type RenderMode = "static" | "server" | "client" | "api";

export type RouteKind =
  | "page"
  | "layout"
  | "group"
  | "sheet"
  | "api"
  | "not-found"
  | "error"
  | "loading"
  | "middleware";

export type RouteSegment =
  | { readonly kind: "static"; readonly value: string }
  | { readonly kind: "param"; readonly name: string }
  | { readonly kind: "optional"; readonly name: string }
  | { readonly kind: "rest"; readonly name: string; readonly optional: boolean };

export interface RouteNode {
  readonly id: string;
  readonly kind: RouteKind;
  readonly file: string;
  readonly path: string;
  readonly fullPattern: string;
  readonly segments: readonly RouteSegment[];
  readonly mode?: RenderMode;
  readonly isIndex: boolean;
  readonly isSheet: boolean;
  readonly group?: string;
  readonly children: readonly RouteNode[];
  readonly layouts: readonly string[];
  readonly middlewares: readonly string[];
  readonly errorBoundary?: string;
  readonly notFoundBoundary?: string;
  readonly loadingBoundary?: string;
}

export interface RouteTree {
  readonly source: "files" | "config";
  readonly rootDir: string;
  readonly routes: readonly RouteNode[];
  readonly apiRoutes: readonly RouteNode[];
  readonly byId: Readonly<Record<string, RouteNode>>;
  readonly layouts: Readonly<Record<string, RouteNode>>;
  readonly middlewares: Readonly<Record<string, RouteNode>>;
  readonly errors: Readonly<Record<string, RouteNode>>;
  readonly notFounds: Readonly<Record<string, RouteNode>>;
  readonly loadings: Readonly<Record<string, RouteNode>>;
}

export interface RouteMatch {
  readonly route: RouteNode;
  readonly pathname: string;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly layouts: readonly RouteNode[];
  readonly middlewares: readonly RouteNode[];
  readonly score: readonly number[];
}

export interface FileEntry {
  /** Posix path relative to the routes directory, e.g. "posts/[id].tsx". */
  readonly relativePath: string;
  /** Posix path relative to the project root, e.g. "app/posts/[id].tsx". */
  readonly file: string;
}

export interface RouteConfigNode {
  readonly kind: RouteKind;
  readonly path?: string;
  readonly file?: string;
  readonly name?: string;
  readonly mode?: RenderMode;
  readonly isIndex?: boolean;
  readonly children?: readonly RouteConfigNode[];
}

export interface CompileOptions {
  readonly rootDir?: string;
  readonly defaultMode?: Exclude<RenderMode, "api">;
}

export class RouteTreeError extends Error {
  readonly code: string;
  readonly file?: string;

  constructor(code: string, message: string, file?: string) {
    super(message);
    this.name = "RouteTreeError";
    this.code = code;
    this.file = file;
  }
}

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

export interface StandardSchemaResult<Output> {
  readonly value?: Output;
  readonly issues?: readonly StandardSchemaIssue[];
}

export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
    readonly types?: {
      readonly input: Input;
      readonly output: Output;
    };
  };
}
