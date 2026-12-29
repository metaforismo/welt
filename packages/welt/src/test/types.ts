export type TestTarget = "web" | "phone";

export type PermissionState = "granted" | "denied" | "prompt";

export interface ScreenElementSummary {
  readonly role: string;
  readonly label: string;
  readonly value?: string;
  readonly testId?: string;
  readonly disabled?: boolean;
  readonly href?: string;
  readonly rect?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface TestScreenSnapshot {
  readonly target: TestTarget;
  readonly url: string;
  readonly title: string;
  readonly elements: readonly ScreenElementSummary[];
  readonly textSnippet: string;
}

export interface WaitOptions {
  readonly timeoutMs?: number;
}

export interface OpenOptions extends WaitOptions {
  readonly headers?: Readonly<Record<string, string>>;
}

export interface TypeOptions extends WaitOptions {
  readonly clear?: boolean;
}

export interface ScrollOptions {
  readonly x?: number;
  readonly y?: number;
  readonly target?: string;
}

export interface PictureOptions {
  readonly fullPage?: boolean;
  readonly scale?: number;
}

export interface UnifiedScreen {
  open(path: string, opts?: OpenOptions): Promise<void>;
  tap(
    target: string | { readonly x: number; readonly y: number },
    opts?: WaitOptions,
  ): Promise<void>;
  type(field: string, value: string, opts?: TypeOptions): Promise<void>;
  choose(fieldOrOption: string, option?: string, opts?: WaitOptions): Promise<void>;
  see(expected: string | RegExp, opts?: WaitOptions): Promise<void>;
  gone(unexpected: string | RegExp, opts?: WaitOptions): Promise<void>;
  back(opts?: WaitOptions): Promise<void>;
  scroll(amountOrOpts: number | "up" | "down" | ScrollOptions): Promise<void>;
  picture(opts?: PictureOptions): Promise<Uint8Array>;
  describe(): Promise<TestScreenSnapshot>;
  url(): Promise<string>;
  title(): Promise<string>;
}

export interface UnifiedClock {
  now(): number;
  set(epochMs: number): Promise<void> | void;
  advance(deltaMs: number): Promise<void> | void;
  restore(): Promise<void> | void;
}

export interface UnifiedNetworkIntercept {
  readonly matcher: string | RegExp | ((url: string, init?: RequestInit) => boolean);
  readonly responder: (request: Request) => Promise<Response> | Response;
}

export interface UnifiedRecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly status?: number;
  readonly resourceType?: string;
  readonly failed?: boolean;
}

export interface UnifiedNetwork {
  intercept(
    matcher: UnifiedNetworkIntercept["matcher"],
    responder: UnifiedNetworkIntercept["responder"],
  ): Promise<void> | void;
  offline(enabled: boolean): Promise<void> | void;
  clear(): void;
  readonly requests: readonly UnifiedRecordedRequest[];
  restore(): Promise<void> | void;
}

export interface UnifiedPermissions {
  grant(name: string): Promise<void> | void;
  deny(name: string): Promise<void> | void;
  reset(name?: string): Promise<void> | void;
  status(name: string): PermissionState;
}

export interface UnifiedTestContext {
  readonly target: TestTarget;
  readonly screen: UnifiedScreen;
  readonly clock: UnifiedClock;
  readonly network: UnifiedNetwork;
  readonly permissions: UnifiedPermissions;
  close(): Promise<void>;
}
