import type { ReactNode } from "react";

/**
 * Strict, zero-`any` TypeScript shape for `react-reconciler` (React 19).
 * Bundled into phone bundles via `registerReconciler(Reconciler)`.
 */
export interface NativeReconcilerHostConfig<Instance, TextInstance, Container, HostContext> {
  supportsMutation: true;
  supportsPersistence: false;
  supportsHydration: false;
  isPrimaryRenderer: boolean;
  noTimeout: number;
  scheduleTimeout: typeof setTimeout;
  cancelTimeout: typeof clearTimeout;
  getRootHostContext(rootContainer: Container): HostContext;
  getChildHostContext(parentHostContext: HostContext, type: string, rootContainer: Container): HostContext;
  getPublicInstance(instance: Instance | TextInstance): Instance | TextInstance;
  prepareForCommit(containerInfo: Container): Record<string, unknown> | null;
  resetAfterCommit(containerInfo: Container): void;
  createInstance(
    type: string,
    props: Record<string, unknown>,
    rootContainer: Container,
    hostContext: HostContext,
  ): Instance;
  createTextInstance(text: string, rootContainer: Container, hostContext: HostContext): TextInstance;
  appendInitialChild(parentInstance: Instance, child: Instance | TextInstance): void;
  finalizeInitialChildren(
    instance: Instance,
    type: string,
    props: Record<string, unknown>,
    rootContainer: Container,
  ): boolean;
  shouldSetTextContent(type: string, props: Record<string, unknown>): boolean;
  appendChild(parentInstance: Instance, child: Instance | TextInstance): void;
  appendChildToContainer(container: Container, child: Instance | TextInstance): void;
  insertBefore(parentInstance: Instance, child: Instance | TextInstance, beforeChild: Instance | TextInstance): void;
  insertInContainerBefore(container: Container, child: Instance | TextInstance, beforeChild: Instance | TextInstance): void;
  removeChild(parentInstance: Instance, child: Instance | TextInstance): void;
  removeChildFromContainer(container: Container, child: Instance | TextInstance): void;
  commitUpdate(
    instance: Instance,
    type: string,
    prevProps: Record<string, unknown>,
    nextProps: Record<string, unknown>,
  ): void;
  commitTextUpdate(textInstance: TextInstance, oldText: string, newText: string): void;
  clearContainer(container: Container): void;
  detachDeletedInstance(node: Instance): void;
  preparePortalMount(containerInfo: Container): void;
  getCurrentUpdatePriority(): number;
  resolveUpdatePriority(): number;
  setCurrentUpdatePriority(newPriority: number): void;
  maySuspendCommit(): boolean;
  preloadInstance(): boolean;
  startSuspendingCommit(): void;
  suspendInstance(): void;
  waitForCommitToBeReady(): null;
  notPendingCommit?: null;
  resetFormInstance?(): void;
  requestPostPaintCallback?(callback: (time: number) => void): void;
  shouldAttemptEagerTransition?(): boolean;
  trackSchedulerEvent?(): void;
  resolveEventType?(): null;
  resolveEventTimeStamp?(): number;
  hideInstance?(instance: Instance): void;
  unhideInstance?(instance: Instance, props: Record<string, unknown>): void;
  hideTextInstance?(textInstance: TextInstance): void;
  unhideTextInstance?(textInstance: TextInstance, text: string): void;
}

export interface NativeFiberRoot {
  readonly __weltFiberRoot?: true;
}

export interface NativeReconcilerInstance<Container> {
  createContainer(
    containerInfo: Container,
    tag: number,
    hydrationCallbacks: null,
    isStrictMode: boolean,
    concurrentUpdatesByDefaultOverride: boolean | null,
    identifierPrefix: string,
    onUncaughtError: (error: unknown) => void,
    onCaughtError: (error: unknown) => void,
    onRecoverableError: (error: unknown) => void,
    transitionCallbacks: null,
  ): NativeFiberRoot;
  updateContainer(element: ReactNode, container: NativeFiberRoot, parentComponent: null, callback?: () => void): void;
  flushSyncFromReconciler?<R>(fn: () => R): R;
  flushSync?<R>(fn: () => R): R;
}

export type ReconcilerFactory = <Instance, TextInstance, Container, HostContext>(
  hostConfig: NativeReconcilerHostConfig<Instance, TextInstance, Container, HostContext>,
) => NativeReconcilerInstance<Container>;
