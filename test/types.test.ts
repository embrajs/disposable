import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AbstractScope,
  type BaseScope,
  type DisposableLike,
  type IDisposable,
  type ManagedDisposer,
  type OwnedScope,
  type Scope,
  type ScopeMap,
  type ScopeOne,
  type ScopeOptions,
  type ScopeSet,
  scope,
  scopeMap,
  scopeOne,
  scopeSet,
  toDisposable,
} from "../src";
import { formatTree, inspect } from "../src/debug";

describe("OwnedScope type boundaries", () => {
  it("returns OwnedScope from scope, scopeSet, and scopeMap, and ScopeOne from scopeOne", () => {
    const s = scope();
    const ss = scopeSet();
    const sm = scopeMap<string>();
    const so = scopeOne<() => void>();

    expectTypeOf(s).toEqualTypeOf<OwnedScope>();
    expectTypeOf(s).toEqualTypeOf<OwnedScope<Scope>>();
    expectTypeOf(ss).toEqualTypeOf<OwnedScope<ScopeSet>>();
    expectTypeOf(sm).toEqualTypeOf<OwnedScope<ScopeMap<string>>>();
    expectTypeOf(so).toEqualTypeOf<ScopeOne<() => void>>();

    expectTypeOf(s).toExtend<Scope>();
    expectTypeOf(s).toExtend<BaseScope>();
    expectTypeOf(s).toExtend<IDisposable>();
    expectTypeOf(s).toExtend<Disposable>();
    expectTypeOf(s).toExtend<DisposableLike>();

    expectTypeOf(ss).toExtend<ScopeSet>();
    expectTypeOf(ss).toExtend<Scope>();
    expectTypeOf(ss).toExtend<DisposableLike>();

    expectTypeOf(sm).toExtend<ScopeMap<string>>();
    expectTypeOf(sm).toExtend<BaseScope>();
    expectTypeOf(sm).toExtend<DisposableLike>();

    expectTypeOf(so).toExtend<OwnedScope<BaseScope>>();
    expectTypeOf(so).toExtend<BaseScope>();
    expectTypeOf(so).toExtend<DisposableLike>();

    s.dispose();
    ss.dispose();
    sm.dispose();
    so.dispose();
    expect(s.disposed).toBe(true);
    expect(ss.disposed).toBe(true);
    expect(sm.disposed).toBe(true);
    expect(so.disposed).toBe(true);
  });

  it("hides dispose, [Symbol.dispose], and full flush on borrowed Scope, ScopeSet, and ScopeMap", () => {
    const ownedScope = scope();
    const borrowedScope: Scope = ownedScope;
    const ownedSet = scopeSet();
    const borrowedSet: ScopeSet = ownedSet;
    const ownedMap = scopeMap<string>();
    const borrowedMap: ScopeMap<string> = ownedMap;
    const parent = scope();

    // Borrowed scopes allow registration, inspection, and debug utilities
    borrowedScope.use(() => {});
    borrowedSet.use(() => {});
    borrowedSet.flush("missing");
    borrowedMap.use("a", () => {});
    borrowedMap.flush("a");

    expect(inspect(borrowedScope).kind).toBe("scope");
    expect(formatTree(borrowedSet)).toContain("scopeSet");
    expect(inspect(borrowedMap).kind).toBe("scopeMap");

    // Compile-time checks: borrowed scopes hide disposal, full flush, and DisposableLike ownership
    if (false as boolean) {
      // @ts-expect-error borrowed Scope hides dispose()
      borrowedScope.dispose();
      // @ts-expect-error borrowed Scope hides [Symbol.dispose]()
      borrowedScope[Symbol.dispose]();
      // @ts-expect-error borrowed Scope hides flush()
      borrowedScope.flush();
      // @ts-expect-error borrowed Scope cannot be adopted as a DisposableLike into another scope
      parent.use(borrowedScope);

      // @ts-expect-error borrowed ScopeSet hides dispose()
      borrowedSet.dispose();
      // @ts-expect-error borrowed ScopeSet hides [Symbol.dispose]()
      borrowedSet[Symbol.dispose]();
      // @ts-expect-error borrowed ScopeSet hides 0-arg full flush()
      borrowedSet.flush();
      // @ts-expect-error borrowed ScopeSet cannot be adopted as a DisposableLike
      parent.use(borrowedSet);

      // @ts-expect-error borrowed ScopeMap hides dispose()
      borrowedMap.dispose();
      // @ts-expect-error borrowed ScopeMap hides [Symbol.dispose]()
      borrowedMap[Symbol.dispose]();
      // @ts-expect-error borrowed ScopeMap hides 0-arg full flush()
      borrowedMap.flush();
      // @ts-expect-error borrowed ScopeMap cannot be adopted as a DisposableLike
      parent.use(borrowedMap);
    }

    // Owned scopes retain full flush() and disposal alongside targeted overloads
    ownedScope.flush();
    ownedSet.flush();
    ownedSet.flush("item");
    ownedMap.flush();
    ownedMap.flush("key");

    parent.use(ownedScope);
    parent.use(ownedSet);
    parent.use(ownedMap);
    parent.dispose();

    expect(ownedScope.disposed).toBe(true);
    expect(ownedSet.disposed).toBe(true);
    expect(ownedMap.disposed).toBe(true);
  });

  it("supports generic functions constrained to OwnedScope<T>", () => {
    function flushAndDispose<T extends BaseScope>(target: OwnedScope<T>): void {
      target.flush();
      target.dispose();
    }

    const s = scope();
    const ss = scopeSet();
    const sm = scopeMap<string>();
    const so = scopeOne();

    flushAndDispose(s);
    flushAndDispose(ss);
    flushAndDispose(sm);
    flushAndDispose(so);

    expect(s.disposed).toBe(true);
    expect(ss.disposed).toBe(true);
    expect(sm.disposed).toBe(true);
    expect(so.disposed).toBe(true);
  });

  it("supports subclassing AbstractScope with hidden internals and OwnedScope boundaries", () => {
    interface DomScope extends Scope {
      listen(target: EventTarget, type: string, listener: EventListener): ManagedDisposer;
    }

    class DomScopeImpl extends AbstractScope implements OwnedScope<DomScope> {
      listen(target: EventTarget, type: string, listener: EventListener): ManagedDisposer {
        target.addEventListener(type, listener);
        return this.use(toDisposable(() => target.removeEventListener(type, listener)));
      }
    }

    const domScope = (options?: ScopeOptions): OwnedScope<DomScope> => new DomScopeImpl(options);

    const owned = domScope();
    const asAbstract: AbstractScope = owned;
    const borrowed: DomScope = owned;

    expectTypeOf(owned).toEqualTypeOf<OwnedScope<DomScope>>();
    expectTypeOf(asAbstract).toEqualTypeOf<OwnedScope>();
    expectTypeOf(owned).toExtend<Scope>();
    expectTypeOf(owned).toExtend<DisposableLike>();

    const target = new EventTarget();
    const stop = borrowed.listen(target, "ping", () => {});
    stop();

    if (false as boolean) {
      // @ts-expect-error AbstractScope cannot be instantiated directly
      new AbstractScope();
      // @ts-expect-error internal fields are hidden from AbstractScope
      asAbstract.items_;
      // @ts-expect-error internal fields are hidden from AbstractScope
      asAbstract.disposed_;
      // @ts-expect-error internal fields are hidden from AbstractScope
      asAbstract.ctrl_;
      // @ts-expect-error borrowed extended scope hides dispose()
      borrowed.dispose();
      // @ts-expect-error borrowed extended scope hides flush()
      borrowed.flush();
    }

    owned.dispose();
    expect(owned.disposed).toBe(true);
  });
});
