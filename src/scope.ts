import { assertAlive, flushScope, type OnDisposeHook, ScopeBase } from "./core.ts";
import { clearDevChildren, linkDevValue, registerDevScope } from "./dev.ts";
import type { DisposableLike, OwnedScope, ScopeOptions } from "./types.ts";
import { createIterableScope, drainEntries, type ScopeEntry, SYM_ON_DISPOSE } from "./utils.ts";

function drainArray(s: ScopeImpl): unknown[] | undefined {
  const items = s.items_;
  s.items_ = null;
  if (items) {
    if (__DEV__) {
      clearDevChildren(s);
    }
    return drainEntries(items.reverse());
  }
}

class ScopeImpl extends ScopeBase implements OwnedScope {
  items_?: ScopeEntry[] | null;

  constructor(options?: ScopeOptions) {
    super(drainArray);
    if (__DEV__) {
      registerDevScope(this, "scope", options?.name, scope, 6);
    }
  }

  get size(): number {
    return this.items_?.length ?? 0;
  }

  use<T extends DisposableLike | null | undefined>(value: T): T {
    assertAlive(this);
    if (value != null) {
      const entry: ScopeEntry = { v: value };
      const hook = (value as { dispose?: Record<symbol, OnDisposeHook> }).dispose?.[SYM_ON_DISPOSE];
      if (hook && !hook(() => this.items_?.splice((this.items_ as ScopeEntry[]).lastIndexOf(entry), 1))) {
        return value;
      }
      (this.items_ ??= []).push(entry);
      if (__DEV__) {
        linkDevValue(this, value);
      }
    }
    return value;
  }

  useAll(items: Iterable<DisposableLike | null | undefined>): void {
    assertAlive(this);
    for (const item of items) {
      this.use(item);
    }
  }

  adopt<T>(value: T, onDispose: (value: T) => void): T {
    assertAlive(this);
    (this.items_ ??= []).push({ v: value, f: onDispose });
    return value;
  }

  flush(): void {
    flushScope(this, drainArray);
  }
}

/**
 * Create an ordered (LIFO) disposal scope.
 */
export function scope(options?: ScopeOptions): OwnedScope;
export function scope(items: Iterable<DisposableLike | null | undefined>, options?: ScopeOptions): OwnedScope;
export function scope(
  itemsOrOptions?: Iterable<DisposableLike | null | undefined> | ScopeOptions,
  maybeOptions?: ScopeOptions,
): OwnedScope {
  return createIterableScope(ScopeImpl, itemsOrOptions, maybeOptions);
}
