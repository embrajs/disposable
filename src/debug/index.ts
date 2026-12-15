import { type DevScopeMeta, getDevRegistry } from "../dev";
import type { BaseScope, ScopeKind } from "../types";

/**
 * Snapshot of a disposal scope's state and active child scopes.
 */
export interface ScopeSnapshot {
  readonly name: string | undefined;
  readonly kind: ScopeKind | "unknown";
  readonly disposed: boolean;
  readonly size: number;
  readonly children: ScopeSnapshot[];
  readonly createdAt?: string;
  readonly disposedAt?: string;
}

/**
 * Result returned by {@link trackLeaks}.
 */
export interface LeakReport<T> {
  readonly result: T;
  /** Root-level leaked scope trees created during tracking. */
  readonly leaks: ScopeSnapshot[];
  /** Total number of undisposed scopes created during tracking. */
  readonly total: number;
  readonly text: string;
}

/**
 * Stateful leak tracker for async tests or `beforeEach` / `afterEach` hooks.
 */
export interface LeakTracker extends Disposable {
  /** Root-level snapshots of scopes created since tracking began that are still alive. */
  leaks(): ScopeSnapshot[];
  /** Total number of undisposed scopes recorded since tracking began. */
  readonly size: number;
  /** Plain-text tree summary of currently leaked scopes. */
  format(): string;
  /** Stop tracking new scopes. */
  stop(): void;
  [Symbol.dispose](): void;
}

function inspectNode(target: BaseScope, visited: Set<object>): ScopeSnapshot {
  let meta: DevScopeMeta | undefined;
  if (__DEV__) {
    meta = getDevRegistry().meta.get(target);
  }
  const children: ScopeSnapshot[] = [];
  if (meta) {
    visited.add(target);
    for (const child of meta.children) {
      if (!visited.has(child)) {
        children.push(inspectNode(child as BaseScope, visited));
      }
    }
  }
  return {
    name: meta?.name,
    kind: meta ? meta.kind : "unknown",
    disposed: target.disposed,
    size: target.size,
    children,
    ...(meta
      ? {
          createdAt: meta.createdAt,
          ...(meta.disposedAt !== undefined ? { disposedAt: meta.disposedAt } : {}),
        }
      : {}),
  };
}

/**
 * Capture a snapshot of a scope and its live child scopes.
 */
export function inspect(target: BaseScope): ScopeSnapshot {
  return inspectNode(target, new Set());
}

function formatLine(node: ScopeSnapshot): string {
  const label = node.name ? `${node.name} (${node.kind})` : node.kind;
  const status = node.disposed ? "disposed" : "alive";
  return `${label} [${status}, size=${node.size}]`;
}

function renderLines(node: ScopeSnapshot, prefix: string, isLast: boolean, isRoot: boolean, lines: string[]): void {
  if (isRoot) {
    lines.push(formatLine(node));
  } else {
    lines.push(`${prefix}${isLast ? "└── " : "├── "}${formatLine(node)}`);
  }
  const childPrefix = isRoot ? "" : `${prefix}${isLast ? "    " : "│   "}`;
  for (let i = 0; i < node.children.length; i++) {
    renderLines(node.children[i], childPrefix, i === node.children.length - 1, false, lines);
  }
}

/**
 * Format a scope and its child tree as a plain-text tree.
 */
export function formatTree(target: BaseScope): string {
  const lines: string[] = [];
  renderLines(inspect(target), "", true, true, lines);
  return lines.join("\n");
}

function renderLeakLines(node: ScopeSnapshot, prefix: string, isLast: boolean, lines: string[]): void {
  lines.push(`${prefix}${isLast ? "└── " : "├── "}${formatLine(node)}`);
  const childPrefix = `${prefix}${isLast ? "    " : "│   "}`;
  if (node.createdAt) {
    lines.push(`${childPrefix}${node.children.length > 0 ? "│   " : "    "}${node.createdAt.split("\n")[0].trim()}`);
  }
  for (let i = 0; i < node.children.length; i++) {
    renderLeakLines(node.children[i], childPrefix, i === node.children.length - 1, lines);
  }
}

function formatLeaks(roots: ScopeSnapshot[], total: number): string {
  if (total === 0) {
    return "No leaked scopes.";
  }
  const header =
    roots.length === total
      ? `Leaked ${total} scope${total === 1 ? "" : "s"}:`
      : `Leaked ${roots.length} root scope${roots.length === 1 ? "" : "s"} (${total} scopes total):`;
  const lines = [header];
  for (let i = 0; i < roots.length; i++) {
    renderLeakLines(roots[i], "", i === roots.length - 1, lines);
  }
  return lines.join("\n");
}

function markReachable(
  node: object,
  active: Set<object>,
  metaMap: WeakMap<object, DevScopeMeta>,
  covered: Set<object>,
): void {
  if (covered.has(node)) return;
  covered.add(node);
  for (const child of (metaMap.get(node) as DevScopeMeta).children) {
    if (active.has(child)) {
      markReachable(child, active, metaMap, covered);
    }
  }
}

function pruneDisposed(active: Set<object>): void {
  for (const s of active) {
    if ((s as BaseScope).disposed) {
      active.delete(s);
    }
  }
}

function collectLeaks(active: Set<object>): ScopeSnapshot[] {
  if (__DEV__) {
    pruneDisposed(active);
    if (active.size === 0) return [];
    const { meta: metaMap } = getDevRegistry();
    const roots: object[] = [];
    const covered = new Set<object>();

    for (const s of active) {
      let hasActiveParent = false;
      for (const parent of (metaMap.get(s) as DevScopeMeta).parents) {
        if (active.has(parent)) {
          hasActiveParent = true;
          break;
        }
      }
      if (!hasActiveParent) {
        roots.push(s);
        markReachable(s, active, metaMap, covered);
      }
    }

    if (covered.size < active.size) {
      for (const s of active) {
        if (!covered.has(s)) {
          roots.push(s);
          markReachable(s, active, metaMap, covered);
        }
      }
    }

    return roots.map((s) => inspect(s as BaseScope));
  }
  return [];
}

/**
 * Create a leak tracker that records all scopes created until {@link LeakTracker.stop} is called
 * and reports any that remain undisposed. No-op in production builds.
 */
export function createLeakTracker(): LeakTracker {
  const active = new Set<object>();
  let unsub: (() => void) | undefined;
  if (__DEV__) {
    const { leakTrackers } = getDevRegistry();
    leakTrackers.add(active);
    unsub = () => {
      leakTrackers.delete(active);
    };
  }

  const stop = (): void => {
    if (unsub) {
      const fn = unsub;
      unsub = undefined;
      fn();
    }
  };

  const leaks = (): ScopeSnapshot[] => collectLeaks(active);

  return {
    leaks,
    get size(): number {
      if (__DEV__) {
        pruneDisposed(active);
      }
      return active.size;
    },
    format: () => formatLeaks(leaks(), active.size),
    stop,
    [Symbol.dispose]: stop,
  };
}

/**
 * Execute `fn` and report any scopes created during execution that were not disposed.
 */
export function trackLeaks<T>(fn: () => T): LeakReport<T> {
  const tracker = createLeakTracker();
  let result: T;
  try {
    result = fn();
  } finally {
    tracker.stop();
  }
  const leaks = tracker.leaks();
  const total = tracker.size;
  return {
    result,
    leaks,
    total,
    text: formatLeaks(leaks, total),
  };
}
