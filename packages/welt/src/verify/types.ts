export type VerifyRule =
  | "cutoff"
  | "overlap"
  | "unnamed"
  | "keyboard"
  | "contrast"
  | "shift"
  | "broken"
  | "error";

export type VerifyProfileName =
  | "phone-light"
  | "phone-dark"
  | "tablet-light"
  | "desktop-light"
  | "desktop-dark"
  | "text-200"
  | "rtl"
  | "slow-network"
  | "js-off";

export interface VerifyFinding {
  readonly code: string;
  readonly rule: VerifyRule;
  readonly severity: "error" | "warning";
  readonly route: string;
  readonly profiles: readonly VerifyProfileName[];
  readonly element: string;
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly fix: string;
}

export interface VerifyRouteSummary {
  readonly route: string;
  readonly file: string;
  readonly profilesChecked: readonly VerifyProfileName[];
  readonly findingCount: number;
  readonly cls: number;
}

export interface VerifyResult {
  readonly ok: boolean;
  readonly root: string;
  readonly url: string;
  readonly routes: readonly VerifyRouteSummary[];
  readonly findings: readonly VerifyFinding[];
  readonly durationMs: number;
}

export interface VerifyOptions {
  /** Project root (discovers routes and starts built/dev server if `url` is omitted). */
  readonly root?: string;
  /** Already-running base URL (e.g. `http://127.0.0.1:3000`). */
  readonly url?: string;
  /** Explicit list of route paths to verify (overrides route tree discovery when provided). */
  readonly routes?: readonly string[];
  /** Explicit list of profiles to run (defaults to all 9 profiles). */
  readonly profiles?: readonly VerifyProfileName[];
  /** Optional map of route path -> relative source file for attribution when running against a URL. */
  readonly routeFiles?: Readonly<Record<string, string>>;
  /** Optional custom handler served ephemerally for programmatic testing. */
  readonly handler?: (request: Request) => Promise<Response>;
}

export interface ElementLocatorHint {
  readonly tag: string;
  readonly selector: string;
  readonly id?: string;
  readonly testId?: string;
  readonly name?: string;
  readonly href?: string;
  readonly src?: string;
  readonly ariaLabel?: string;
  readonly text?: string;
  readonly className?: string;
}

export const ALL_VERIFY_PROFILES: readonly VerifyProfileName[] = [
  "desktop-light",
  "desktop-dark",
  "tablet-light",
  "phone-light",
  "phone-dark",
  "text-200",
  "rtl",
  "slow-network",
  "js-off",
];

export const VERIFY_RULE_CODES: Readonly<Record<VerifyRule, string>> = {
  cutoff: "WELT_ERR_VERIFY_CUTOFF",
  overlap: "WELT_ERR_VERIFY_OVERLAP",
  unnamed: "WELT_ERR_VERIFY_UNNAMED",
  keyboard: "WELT_ERR_VERIFY_KEYBOARD",
  contrast: "WELT_ERR_VERIFY_CONTRAST",
  shift: "WELT_ERR_VERIFY_SHIFT",
  broken: "WELT_ERR_VERIFY_BROKEN",
  error: "WELT_ERR_VERIFY_ERROR",
};
