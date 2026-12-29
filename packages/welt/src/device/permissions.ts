export interface DevicePermissionRule {
  readonly service: string;
  readonly configKey: string;
  readonly plistKey: string;
  readonly swiftFlag: string;
  readonly description: string;
}

export const ALL_DEVICE_SERVICES = [
  "haptics",
  "clipboard",
  "share",
  "linking",
  "notifications",
  "location",
  "camera",
  "photos",
  "files",
  "keychain",
  "biometrics",
  "network",
  "contacts",
  "calendar",
  "motion",
  "appState",
  "keyboard",
  "screen",
  "battery",
  "speech",
  "review",
  "purchases",
  "backgroundTasks",
] as const;

export type DeviceServiceName = (typeof ALL_DEVICE_SERVICES)[number];

export const DEVICE_SWIFT_FLAGS: Readonly<Record<DeviceServiceName, string>> = {
  haptics: "WELT_DEV_HAPTICS",
  clipboard: "WELT_DEV_CLIPBOARD",
  share: "WELT_DEV_SHARE",
  linking: "WELT_DEV_LINKING",
  notifications: "WELT_DEV_NOTIFICATIONS",
  location: "WELT_DEV_LOCATION",
  camera: "WELT_DEV_CAMERA",
  photos: "WELT_DEV_PHOTOS",
  files: "WELT_DEV_FILES",
  keychain: "WELT_DEV_KEYCHAIN",
  biometrics: "WELT_DEV_BIOMETRICS",
  network: "WELT_DEV_NETWORK",
  contacts: "WELT_DEV_CONTACTS",
  calendar: "WELT_DEV_CALENDAR",
  motion: "WELT_DEV_MOTION",
  appState: "WELT_DEV_APP_STATE",
  keyboard: "WELT_DEV_KEYBOARD",
  screen: "WELT_DEV_SCREEN",
  battery: "WELT_DEV_BATTERY",
  speech: "WELT_DEV_SPEECH",
  review: "WELT_DEV_REVIEW",
  purchases: "WELT_DEV_PURCHASES",
  backgroundTasks: "WELT_DEV_BACKGROUND_TASKS",
};

/** Required iOS Info.plist permission usage description rules per device service. */
export const DEVICE_PERMISSION_RULES: readonly DevicePermissionRule[] = [
  {
    service: "camera",
    configKey: "camera",
    plistKey: "NSCameraUsageDescription",
    swiftFlag: "WELT_DEV_CAMERA",
    description: "Required when importing `camera` from `welt/device`.",
  },
  {
    service: "photos",
    configKey: "photos",
    plistKey: "NSPhotoLibraryUsageDescription",
    swiftFlag: "WELT_DEV_PHOTOS",
    description: "Required when importing `photos` from `welt/device`.",
  },
  {
    service: "location",
    configKey: "location",
    plistKey: "NSLocationWhenInUseUsageDescription",
    swiftFlag: "WELT_DEV_LOCATION",
    description: "Required when importing `location` from `welt/device`.",
  },
  {
    service: "biometrics",
    configKey: "biometrics",
    plistKey: "NSFaceIDUsageDescription",
    swiftFlag: "WELT_DEV_BIOMETRICS",
    description: "Required when importing `biometrics` from `welt/device`.",
  },
  {
    service: "contacts",
    configKey: "contacts",
    plistKey: "NSContactsUsageDescription",
    swiftFlag: "WELT_DEV_CONTACTS",
    description: "Required when importing `contacts` from `welt/device`.",
  },
  {
    service: "calendar",
    configKey: "calendar",
    plistKey: "NSCalendarsUsageDescription",
    swiftFlag: "WELT_DEV_CALENDAR",
    description: "Required when importing `calendar` from `welt/device`.",
  },
  {
    service: "motion",
    configKey: "motion",
    plistKey: "NSMotionUsageDescription",
    swiftFlag: "WELT_DEV_MOTION",
    description: "Required when importing `motion` from `welt/device`.",
  },
  {
    service: "speech",
    configKey: "speech",
    plistKey: "NSSpeechRecognitionUsageDescription",
    swiftFlag: "WELT_DEV_SPEECH",
    description: "Required when importing `speech` from `welt/device`.",
  },
  {
    service: "speech",
    configKey: "microphone",
    plistKey: "NSMicrophoneUsageDescription",
    swiftFlag: "WELT_DEV_SPEECH",
    description: "Required for audio capture when importing `speech` from `welt/device`.",
  },
];

export const KNOWN_IOS_PERMISSION_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  DEVICE_PERMISSION_RULES.flatMap((rule) => [
    [rule.configKey, rule.plistKey],
    [rule.plistKey, rule.plistKey],
  ]),
);

export function resolveIosPlistEntries(iosConfig: IosPermissionsConfig = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, rawVal] of Object.entries(iosConfig.permissions ?? {})) {
    const plistKey = KNOWN_IOS_PERMISSION_KEYS[key];
    if (!plistKey || typeof rawVal !== "string") continue;
    const trimmed = rawVal.trim();
    if (trimmed.length > 0) {
      out[plistKey] = trimmed;
    }
  }
  return out;
}

export interface SourceFileInput {
  readonly file: string;
  readonly content: string;
}

export interface ImportedDeviceServiceRef {
  readonly service: DeviceServiceName;
  readonly file: string;
  readonly line: number;
}

export interface IosPermissionsConfig {
  readonly permissions?: Readonly<Record<string, string | undefined>>;
  readonly backgroundTaskIdentifiers?: readonly string[];
}

export interface DevicePermissionBuildError {
  readonly code: "WELT_ERR_MISSING_PERMISSION";
  readonly file: string;
  readonly line: number;
  readonly service: string;
  readonly plistKey: string;
  readonly message: string;
  readonly fix: string;
}

export interface DevicePermissionValidationResult {
  readonly ok: boolean;
  readonly services: readonly DeviceServiceName[];
  readonly swiftFlags: readonly string[];
  readonly plistEntries: Readonly<Record<string, string>>;
  readonly errors: readonly DevicePermissionBuildError[];
}

const SERVICE_SET = new Set<string>(ALL_DEVICE_SERVICES);
const SUBPATH_TO_SERVICE: Readonly<Record<string, DeviceServiceName>> = {
  haptics: "haptics",
  clipboard: "clipboard",
  share: "share",
  linking: "linking",
  notifications: "notifications",
  location: "location",
  camera: "camera",
  photos: "photos",
  files: "files",
  keychain: "keychain",
  biometrics: "biometrics",
  network: "network",
  contacts: "contacts",
  calendar: "calendar",
  motion: "motion",
  "app-state": "appState",
  appState: "appState",
  keyboard: "keyboard",
  screen: "screen",
  battery: "battery",
  speech: "speech",
  review: "review",
  purchases: "purchases",
  "background-tasks": "backgroundTasks",
  backgroundTasks: "backgroundTasks",
};

function lineAt(content: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Statically scans source files for imports from `welt/device` or `welt/device/<service>`
 * so both permission checks and selective iOS compilation only include imported services.
 */
export function scanImportedDeviceServices(files: readonly SourceFileInput[]): ImportedDeviceServiceRef[] {
  const seen = new Map<string, ImportedDeviceServiceRef>();
  const importRe = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']/g;

  for (const f of files) {
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(f.content)) !== null) {
      const fullStmt = m[0]!;
      if (/^import\s+type\b/.test(fullStmt)) continue;
      const specifiers = m[1]!;
      const mod = m[2]!;
      const line = lineAt(f.content, m.index);

      if (mod === "welt/device" || mod.endsWith("/device") || mod.endsWith("/device/index.js")) {
        for (const rawSpec of specifiers.split(",")) {
          const clean = rawSpec.trim();
          if (!clean || clean.startsWith("type ")) continue;
          const imported = clean.split(/\s+as\s+/)[0]!.trim();
          if (SERVICE_SET.has(imported)) {
            const svc = imported as DeviceServiceName;
            if (!seen.has(svc)) seen.set(svc, { service: svc, file: f.file, line });
          }
        }
      } else {
        const subMatch = /(?:^|\/)device\/([A-Za-z0-9_-]+)(?:\.[jt]s)?$/.exec(mod);
        if (subMatch) {
          const svc = SUBPATH_TO_SERVICE[subMatch[1]!];
          if (svc && !seen.has(svc)) {
            seen.set(svc, { service: svc, file: f.file, line });
          }
        }
      }
    }
  }

  return Array.from(seen.values());
}

/**
 * Validates that every permission-requiring device service imported by the app has a non-empty
 * usage description configured. Missing permission text is a build error (`WELT_ERR_MISSING_PERMISSION`).
 */
export function validateDevicePermissions(
  files: readonly SourceFileInput[],
  iosConfig: IosPermissionsConfig = {},
): DevicePermissionValidationResult {
  const refs = scanImportedDeviceServices(files);
  const perms = iosConfig.permissions ?? {};
  const errors: DevicePermissionBuildError[] = [];
  const plistEntries: Record<string, string> = {};

  for (const ref of refs) {
    const rules = DEVICE_PERMISSION_RULES.filter((r) => r.service === ref.service);
    for (const rule of rules) {
      const configured = (perms[rule.configKey] ?? perms[rule.plistKey] ?? "").trim();
      if (configured.length === 0) {
        errors.push({
          code: "WELT_ERR_MISSING_PERMISSION",
          file: ref.file,
          line: ref.line,
          service: ref.service,
          plistKey: rule.plistKey,
          message: `Missing iOS permission text "${rule.plistKey}" required by "${ref.service}" imported at ${ref.file}:${ref.line}.`,
          fix: `Add ios.permissions.${rule.configKey} (or "${rule.plistKey}") with a clear user-facing explanation in welt.config.ts.`,
        });
      } else {
        plistEntries[rule.plistKey] = configured;
      }
    }

    if (ref.service === "backgroundTasks") {
      const ids = iosConfig.backgroundTaskIdentifiers ?? [];
      if (ids.length === 0) {
        errors.push({
          code: "WELT_ERR_MISSING_PERMISSION",
          file: ref.file,
          line: ref.line,
          service: ref.service,
          plistKey: "BGTaskSchedulerPermittedIdentifiers",
          message: `Missing "BGTaskSchedulerPermittedIdentifiers" required by "backgroundTasks" imported at ${ref.file}:${ref.line}.`,
          fix: `Add ios.backgroundTaskIdentifiers in welt.config.ts.`,
        });
      }
    }
  }

  const services = refs.map((r) => r.service);
  const swiftFlags = services.map((s) => DEVICE_SWIFT_FLAGS[s]);

  return {
    ok: errors.length === 0,
    services,
    swiftFlags,
    plistEntries,
    errors,
  };
}
