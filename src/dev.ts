import type { ScopeKind } from "./types";
import type { ScopeEntry } from "./utils";

/**
 * Dev metadata attached to scopes when `__DEV__` is enabled.
 * @internal
 */
export interface DevScopeMeta {
  readonly kind: ScopeKind;
  readonly name: string | undefined;
  readonly createdAt: string;
  readonly disposedAt: string | undefined;
  readonly children: Set<object>;
  readonly parents: Set<object>;
}

interface RawStack {
  readonly err: { stack?: string };
  readonly skip: number;
}

interface InternalDevScopeMeta extends DevScopeMeta {
  disposedErr?: RawStack;
}

/**
 * Shared dev registry stored on `globalThis` so `@embra/disposable` and `@embra/disposable/debug`
 * share state across separate bundle entry points without polluting public exports.
 * @internal
 */
export interface DevRegistry {
  readonly meta: WeakMap<object, DevScopeMeta>;
  readonly byDispose: WeakMap<object, object>;
  readonly leakTrackers: Set<Set<object>>;
}

const DEV_REGISTRY_KEY = /* @__PURE__ */ Symbol.for("@embra/disposable/dev");

/** @internal */
export function getDevRegistry(): DevRegistry {
  const globals = globalThis as Record<symbol, DevRegistry | undefined>;
  return (globals[DEV_REGISTRY_KEY] ??= {
    meta: new WeakMap(),
    byDispose: new WeakMap(),
    leakTrackers: new Set(),
  });
}

type StackEntry = ((...args: any[]) => unknown) | (abstract new (...args: any[]) => unknown);

function captureRawStack(entryFn?: StackEntry, fallbackSkip = 4): RawStack {
  if (entryFn && typeof Error.captureStackTrace === "function") {
    const err: { stack?: string } = {};
    Error.captureStackTrace(err, entryFn);
    return { err, skip: 1 };
  }
  return { err: new Error(), skip: fallbackSkip };
}

function formatStack(raw: RawStack): string {
  const lines = (raw.err.stack as string).split("\n");
  const start = lines[0].startsWith("Error") ? raw.skip : raw.skip - 1;
  return lines.slice(start).join("\n");
}

function inferNameFromStack(stack: string): string | undefined {
  const lines = stack.split("\n");
  const line = lines[0].includes("<instance_members_initializer>") ? lines[1] : lines[0];
  if (!line) return undefined;
  const v8 = /^\s*at (?:async )?(?:new )?([^\s(]+)(?: \[as [^\]]+\])? \(/.exec(line);
  if (v8) {
    return v8[1].includes("<") ? undefined : v8[1];
  }
  const jsc = /^([^\s@]+)@/.exec(line);
  if (jsc) {
    return jsc[1] === "anonymous" ? undefined : jsc[1];
  }
  return undefined;
}

function resolveDevScope(value: unknown): object | undefined {
  const { meta, byDispose } = getDevRegistry();
  if (meta.has(value as object)) return value as object;
  if (typeof value === "function") return byDispose.get(value);
  const dispose = (value as { dispose?: unknown }).dispose;
  return typeof dispose === "function" ? byDispose.get(dispose) : undefined;
}

/** @internal */
export function registerDevScope(
  scope: { dispose: () => void },
  kind: ScopeKind,
  name?: string,
  entryFn?: StackEntry,
  fallbackSkip?: number,
): void {
  const { meta, byDispose, leakTrackers } = getDevRegistry();
  const createdRaw = captureRawStack(entryFn, fallbackSkip);
  let resolvedName: string | undefined = name;
  let hasName = name !== undefined;
  let resolvedCreatedAt: string | undefined;
  let resolvedDisposedAt: string | undefined;

  const entry: InternalDevScopeMeta = {
    kind,
    get name(): string | undefined {
      if (!hasName) {
        hasName = true;
        resolvedName = inferNameFromStack(entry.createdAt);
      }
      return resolvedName;
    },
    get createdAt(): string {
      return (resolvedCreatedAt ??= formatStack(createdRaw));
    },
    get disposedAt(): string | undefined {
      return entry.disposedErr ? (resolvedDisposedAt ??= formatStack(entry.disposedErr)) : undefined;
    },
    children: new Set(),
    parents: new Set(),
  };

  meta.set(scope, entry);
  byDispose.set(scope.dispose, scope);
  for (const tracker of leakTrackers) {
    tracker.add(scope);
  }
}

/** @internal */
export function aliasDevDispose(alias: () => void, target: () => void): void {
  const { byDispose } = getDevRegistry();
  const scope = byDispose.get(target);
  if (scope) {
    byDispose.set(alias, scope);
  }
}

/** @internal */
export function markDevDisposed(scope: object, disposeFn?: () => void): void {
  const { meta, leakTrackers } = getDevRegistry();
  const entry = meta.get(scope) as InternalDevScopeMeta | undefined;
  if (entry) {
    entry.disposedErr = captureRawStack(disposeFn);
    for (const parent of entry.parents) {
      (meta.get(parent) as DevScopeMeta).children.delete(scope);
    }
    entry.parents.clear();
  }
  for (const tracker of leakTrackers) {
    tracker.delete(scope);
  }
}

/** @internal */
export function linkDevValue(parent: object, value: unknown): void {
  const child = resolveDevScope(value);
  if (child) {
    const { meta } = getDevRegistry();
    const parentMeta = meta.get(parent);
    const childMeta = meta.get(child) as InternalDevScopeMeta | undefined;
    if (parentMeta && childMeta && childMeta.disposedErr === undefined) {
      parentMeta.children.add(child);
      childMeta.parents.add(parent);
    }
  }
}

/** @internal */
export function unlinkDevValue(parent: object, entry: ScopeEntry): void {
  if (!entry.f) {
    const child = resolveDevScope(entry.v);
    if (child) {
      const { meta } = getDevRegistry();
      const parentMeta = meta.get(parent);
      if (parentMeta) {
        parentMeta.children.delete(child);
        (meta.get(child) as DevScopeMeta).parents.delete(parent);
      }
    }
  }
}

/** @internal */
export function clearDevChildren(parent: object): void {
  const { meta } = getDevRegistry();
  const parentMeta = meta.get(parent);
  if (parentMeta) {
    for (const child of parentMeta.children) {
      (meta.get(child) as DevScopeMeta).parents.delete(parent);
    }
    parentMeta.children.clear();
  }
}

/** @internal */
export function getDevDisposedMessage(scope: object): string {
  const entry = getDevRegistry().meta.get(scope);
  if (!entry) {
    return "disposed";
  }
  const label = entry.name ? `${entry.kind} "${entry.name}"` : entry.kind;
  return `Cannot use disposed ${label}.\nOriginally disposed at:\n${entry.disposedAt}`;
}
