# Welt Cross-Team Seams

Shared interface contract between the web half (`packages/welt`, `packages/create-welt`, root files) and the phone half (`packages/protocol`, `crates/layout`, `hosts/`, `packages/welt/src/native/`, `test/phone`, `bench/phone`). Each engineer adds to their own sections and does not rewrite the other's.

---

## Phone Half Seams

### 1. Router State Shape (`packages/welt/src/router/core` <-> `packages/welt/src/native/navigation.tsx`)

Until `packages/welt/src/router/core` exports this contract directly, both sides share the following state shape so UIKit navigation (`UINavigationController`, `UITabBarController`, `UISheetPresentationController`) and the router stay synchronized in both directions (JS navigation drives UIKit; swipe-back, tab taps, and sheet pull-to-dismiss update the router).

```ts
export type PresentationKind = "push" | "sheet" | "fullScreen" | "replace";

export interface RouteEntry {
  key: string;
  pathname: string;
  params: Record<string, string>;
  search: Record<string, string>;
  title?: string;
  presentation?: PresentationKind;
  headerShown?: boolean;
  largeTitle?: boolean;
  backTitle?: string;
}

export interface TabRouteState {
  id: string;
  title: string;
  icon?: string;
  badge?: string | null;
  stack: RouteEntry[];
}

export interface RouterState {
  kind: "stack" | "tabs";
  /** Active stack when kind === "stack". */
  stack: RouteEntry[];
  /** Tab list when kind === "tabs". */
  tabs: TabRouteState[];
  activeTab: number;
  /** Modal sheets presented over the active navigator. */
  sheets: RouteEntry[];
}

export type NativeNavEvent =
  | { type: "navPop"; tabId?: string; count: number; targetKey?: string }
  | { type: "tabSelect"; index: number }
  | { type: "sheetDismiss"; key: string };

export interface RouterStore {
  getState(): RouterState;
  subscribe(listener: (state: RouterState) => void): () => void;
  navigate(to: string, opts?: { params?: Record<string, string>; search?: Record<string, string>; title?: string; presentation?: PresentationKind }): void;
  replace(to: string, opts?: { params?: Record<string, string>; search?: Record<string, string>; title?: string }): void;
  back(): void;
  selectTab(index: number): void;
  openSheet(entry: Omit<RouteEntry, "key"> & { key?: string }): void;
  dismissSheet(key?: string): void;
  /** Called by the native host when swipe-back, tab tap, or sheet swipe-down occurs. */
  syncFromNative(event: NativeNavEvent): void;
}
```

### 2. Commit Protocol (`@welt/protocol` in `packages/protocol`)

- Package name: `@welt/protocol` (`packages/protocol`).
- Wire specification: [docs/protocol.md](protocol.md).
- Shared cross-language test vectors: `packages/protocol/vectors/vectors.json` (verified identically by TypeScript tests and Swift `WeltHostTests`).

### 3. Native Runtime & CLI Hooks (`packages/welt/src/native/`)

- `packages/welt/src/native/index.ts` exports:
  - Elements: `View`, `Text`, `Image`, `Scroll`, `List`, `TextField`, `TextArea`, `Pressable`, `Switch`, `Slider`, `Button`, `Picker`, `DatePicker`, `Alert`, `Sheet`, and `HTML_ELEMENT_TABLE`.
  - Navigation: `Stack`, `Tabs`, `SheetRoute`, `createMemoryRouterStore`, `useRouter`, `useRoute`, `useSafeAreaInsets`, `useColorScheme`, `useKeyboard`.
  - Renderer: `createHostConfig`, `registerReconciler`, `mountNativeApp`, `dispatchNativeEvent`.
  - Fast Refresh dev client: `installFastRefresh`, `connectDevSocket`.
  - Simulator driver (product-agnostic interface): `createSimulatorSession` exposing `describe`, `tap`, `type`, `scroll`, `picture`, `frames`, `setHardware`, `destroy`.
  - CLI runner for `welt run ios`: `runIosCommand` in `packages/welt/src/native/cli-ios.ts`.

### 4. Exact Lines Needed in Root / `packages/welt` Files (Owned by Web Half)

When integrating the phone half into `packages/welt` exports and CLI:
1. In `packages/welt/package.json` `"exports"`, add:
   ```json
   "./native": { "types": "./dist/native/index.d.ts", "import": "./dist/native/index.js" },
   "./native/simulator": { "types": "./dist/native/simulator.d.ts", "import": "./dist/native/simulator.js" }
   ```
2. In `packages/welt/src/cli/bin.ts` (or command router), dispatch `welt run ios` to `runIosCommand(args)` from `../native/cli-ios.js`.
3. When bundling phone apps, `react-reconciler` is bundled into the phone JS bundle (not needed at web runtime).

---

## Web Half Seams

### 1. DOM-Free Router Core (`packages/welt/src/router/core`, exported as `welt/router/core`)

- Zero DOM, zero Node built-ins, strict TypeScript (no `any`), JSON-serializable state.
- Tree compilers: `compileFromFiles(entries, options)` and `compileFromConfig(nodes, options)` produce the same `RouteTree` IR (groups, `[id]`, `[[opt]]`, `[...rest]`, `[[...rest]]`, `*.sheet.*`, `+static`/`+server`/`+client`/`+api`, layouts, middlewares, `+error`, `+not-found`, `+loading`).
- Ranked matching: `createMatcher(routes, tree)` and `matchRoute(tree, pathname)` / `matchApiRoute(tree, pathname)`.
- Standard Schema v1 validation (zero runtime dependency): `validateWithSchema`, `validateWithSchemaSync`, `isStandardSchema`.
- Typed URLs: `href(pattern, params?, search?)` with `RouteTypeRegistry` augmented by `welt types`.
- Pure navigation transitions:
  - `NavigationState` / `createNavigationState` / `transitionNavigation` / `getScreenVisibility` / `serializeNavigationState` / `deserializeNavigationState` (`navigation.ts`).
  - Phone-compatible `RouterState` / `RouteEntry` / `TabRouteState` / `PresentationKind` / `NativeNavEvent` / `RouterStore` / `createRouterStore` / `applyNativeNavEvent` (`store.ts`), matching Phone Half Seam #1 verbatim.

### 2. CLI & Export Integration Notes

- `welt/cli` dynamically checks for `../native/cli-ios.js` when `welt run ios` is invoked, so web builds succeed before and after `packages/welt/src/native/` lands.
- When `packages/welt/src/native/` is ready to compile with `packages/welt`, remove `src/native/**` from `exclude` in `tsconfig.json` and `packages/welt/tsconfig.json`, and add `./native` and `./native/simulator` to `packages/welt/package.json` `"exports"` as noted in Phone Half Seam #4.
- Shared capability table lives in `packages/welt/src/capabilities.ts` (exported as `welt/capabilities`) and is read by both `welt check` and the test suite.

### 3. Data SQLite Host Driver Seam (`packages/welt/src/data/driver.ts` <-> `hosts/ios`)

`welt/data` runs over Node `node:sqlite`, Bun `bun:sqlite`, browser IndexedDB (0 B WASM), and any native host that fills the 5-method `SqliteDriver` interface (`packages/welt/src/data/driver.ts`):

```ts
export type SqlParam = string | number | bigint | Uint8Array | null;

export interface SqliteDriver {
  readonly kind: "node-sqlite" | "bun-sqlite" | "phone-sqlite" | "custom-sqlite";
  exec(sql: string): Promise<void> | void;
  query<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]> | T[];
  run(sql: string, params?: readonly SqlParam[]): Promise<{ readonly changes: number }> | { readonly changes: number };
  transaction<T>(fn: () => Promise<T> | T): Promise<T>;
  close(): Promise<void> | void;
}
```

When `hosts/ios` bridges iOS's built-in `libsqlite3.tbd` into JavaScriptCore with `exec`, `query`, `run`, `transaction`, and `close`, `openDatabase({ schema, migrations, driver, sync })` provides typed tables, ordered migrations, live queries, and field-level LWW sync on iPhone with zero extra native dependencies.

