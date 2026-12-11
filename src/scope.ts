import { assertAlive, flushScope, type OnDisposeHook, ScopeBase } from "./core";
import { clearDevChildren, linkDevValue, registerDevScope } from "./dev";
import type { DisposableLike, OwnedScope, ScopeOptions } from "./types";
import { createIterableScope, dispose, SYM_ON_DISPOSE } from "./utils";

function drainArray(s: ScopeImpl): unknown[] | undefined {
  const items = s.items_;
  s.items_ = null;
  if (items) {
    if (__DEV__) {
      clearDevChildren(s);
    }
    let errors: unknown[] | undefined;
    for (let i = items.length - 1; i >= 0; i--) {
      try {
        dispose(items[i]);
      } catch (err) {
        (errors ??= []).push(err);
      }
    }
    return errors;
  }
}

class ScopeImpl extends ScopeBase implements OwnedScope {
  items_?: DisposableLike[] | null;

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
      let items: DisposableLike[];
      const hook = (value as { dispose?: Record<symbol, OnDisposeHook> }).dispose?.[SYM_ON_DISPOSE];
      if (hook && !hook(() => this.items_ === items && items.splice(items.lastIndexOf(value), 1))) {
        return value;
      }
      (items = this.items_ ??= []).push(value);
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
    (this.items_ ??= []).push(() => onDispose(value));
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
