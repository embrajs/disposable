import { describe, expect, it } from "vitest";
import { AbstractScope, type BaseScope, type OwnedScope, scope, scopeMap, scopeOne, scopeSet } from "../src";
import { createLeakTracker, formatTree, inspect, trackLeaks } from "../src/debug";
import { setDevMode } from "./setup";

describe("debug", () => {
  it("inspects scopes and formats deterministic plain-text trees", () => {
    const root = scope({ name: "App" });
    const modal = root.use(scopeSet({ name: "Modal" }));
    const timers = root.use(scopeMap<string>({ name: "Timers" }));
    const active = modal.use(scopeOne({ name: "Active" }));
    const unnamed = modal.use(scope());
    active.use(() => {});
    timers.use("t", () => {});

    const snap = inspect(root);
    expect(snap.name).toBe("App");
    expect(snap.kind).toBe("scope");
    expect(snap.disposed).toBe(false);
    expect(snap.size).toBe(2);
    expect(snap.createdAt).toBeDefined();
    expect(snap.disposedAt).toBeUndefined();
    expect(snap.children).toHaveLength(2);

    const tree = formatTree(root);
    expect(tree).toBe(
      [
        "App (scope) [alive, size=2]",
        "├── Modal (scopeSet) [alive, size=2]",
        "│   ├── Active (scopeOne) [alive, size=1]",
        "│   └── scope [alive, size=0]",
        "└── Timers (scopeMap) [alive, size=1]",
      ].join("\n"),
    );

    // Disposing a child unlinks it from the parent dev tree
    unnamed.dispose();
    expect(formatTree(modal)).toBe(
      ["Modal (scopeSet) [alive, size=2]", "└── Active (scopeOne) [alive, size=1]"].join("\n"),
    );

    // Disposing updates status and disposedAt
    root.dispose();
    const after = inspect(root);
    expect(after.disposed).toBe(true);
    expect(after.disposedAt).toBeDefined();
    expect(formatTree(root)).toBe("App (scope) [disposed, size=0]");
  });

  it("tracks encapsulated scopes via .dispose and detached dispose callbacks", () => {
    class Logger {
      readonly #scope = scope({ name: "Logger" });
      readonly dispose = this.#scope.dispose;
    }

    const root = scope({ name: "App" });
    const logger = root.use(new Logger());
    const detached = scope({ name: "Detached" });
    root.use(detached.dispose);

    // Non-scope disposables & already-disposed scopes are not linked as children
    const dead = scope({ name: "Dead" });
    dead.dispose();
    root.use(dead);
    root.use({ dispose() {} });
    root.use({ [Symbol.dispose]() {} });

    expect(formatTree(root)).toBe(
      [
        "App (scope) [alive, size=5]",
        "├── Logger (scope) [alive, size=0]",
        "└── Detached (scope) [alive, size=0]",
      ].join("\n"),
    );

    // Early disposal of child unlinks it from dev tree
    logger.dispose();
    expect(formatTree(root)).toBe(["App (scope) [alive, size=5]", "└── Detached (scope) [alive, size=0]"].join("\n"));

    root.dispose();
    expect(detached.disposed).toBe(true);
  });

  it("updates dev tree on remove(), prod-mode mutations, and prod-created scopes", () => {
    // remove() unlinks child scopes and handles adopted/non-scope entries
    const set = scopeSet({ name: "Set" });
    const setChild = set.use(scope({ name: "SetChild" }));
    const setFn = set.use(() => {});
    set.adopt("raw", () => {});
    set.remove(setChild);
    set.remove(setFn);
    set.remove("raw");
    expect(inspect(set).children).toHaveLength(0);
    setChild.dispose();
    set.dispose();

    const map = scopeMap<string>({ name: "Map" });
    const mapChild = map.use("k", scope({ name: "MapChild" }));
    expect(inspect(map).children).toHaveLength(1);
    map.remove("k");
    expect(inspect(map).children).toHaveLength(0);
    mapChild.dispose();
    map.dispose();

    const one = scopeOne({ name: "One" });
    const oneChild = one.use(scope({ name: "OneChild" }));
    expect(inspect(one).children).toHaveLength(1);
    one.remove();
    expect(inspect(one).children).toHaveLength(0);
    oneChild.dispose();
    one.dispose();

    // Prod-created scope mutated in dev mode has no dev meta
    setDevMode(false);
    const prodMap = scopeMap<string>();
    setDevMode(true);
    const prodChild = prodMap.use("c", scope());
    prodMap.remove("c");
    prodMap.use("d", () => {});
    prodChild.dispose();
    prodMap.dispose();

    // Prod-mode branches for scopeMap and scopeOne
    setDevMode(false);
    const pm = scopeMap<string>();
    pm.use("a", () => {});
    pm.remove("a");
    pm.use("b", () => {});
    pm.dispose();

    const po = scopeOne();
    po.use(() => {});
    po.remove();
    po.use(() => {});
    po.dispose();
    setDevMode(true);
  });

  it("handles cyclic child links safely during inspect", () => {
    const a = scope({ name: "A" });
    const b = scope({ name: "B" });
    a.use(b);
    b.use(a);
    const snap = inspect(a);
    expect(snap.children).toHaveLength(1);
    expect(snap.children[0].children).toHaveLength(0);
    a.dispose();
  });

  it("tracks leaked scopes with trackLeaks and createLeakTracker", () => {
    const clean = trackLeaks(() => {
      using s = scope({ name: "temp" });
      s.use(() => {});
      return 42;
    });
    expect(clean.result).toBe(42);
    expect(clean.leaks).toEqual([]);
    expect(clean.text).toBe("No leaked scopes.");

    let leaked1: OwnedScope<BaseScope> | undefined;
    let leaked2: OwnedScope<BaseScope> | undefined;
    const report = trackLeaks(() => {
      leaked1 = scope({ name: "LeakA" });
      leaked2 = scopeSet({ name: "LeakB" });
      return "done";
    });
    expect(report.result).toBe("done");
    expect(report.leaks).toHaveLength(2);
    expect(report.text).toContain("Leaked 2 scopes:");
    expect(report.text).toContain("LeakA (scope)");
    expect(report.text).toContain("LeakB (scopeSet)");
    leaked1?.dispose();
    leaked2?.dispose();

    // Single leak pluralization + createLeakTracker with using
    let single: OwnedScope<BaseScope> | undefined;
    {
      using tracker = createLeakTracker();
      single = scope({ name: "Single" });
      expect(tracker.leaks()).toHaveLength(1);
      expect(tracker.format()).toContain("Leaked 1 scope:");
      tracker.stop();
      tracker.stop(); // idempotent
    }
    single?.dispose();
  });

  it("degrades gracefully in production mode", () => {
    setDevMode(false);
    const s1 = scope();
    const s2 = scopeSet();
    const s3 = scopeMap();
    const s4 = scopeOne();
    const custom: BaseScope = {
      disposed: false,
      size: 0,
      signal: new AbortController().signal,
    };

    expect(inspect(s1).kind).toBe("unknown");
    expect(inspect(s2).kind).toBe("unknown");
    expect(inspect(s3).kind).toBe("unknown");
    expect(inspect(s4).kind).toBe("unknown");
    expect(inspect(custom).kind).toBe("unknown");
    expect(inspect(s1).createdAt).toBeUndefined();

    const report = trackLeaks(() => {
      const leaked = scope();
      return leaked;
    });
    expect(report.leaks).toEqual([]);
    expect(report.text).toBe("No leaked scopes.");

    s1.dispose();
    s2.dispose();
    s3.dispose();
    s4.dispose();
    report.result.dispose();
  });

  it("lazily infers caller names across classes, functions, and methods", () => {
    class SearchBox {
      readonly #s = scope();
      readonly #set = scopeSet();
      readonly #map = scopeMap();
      readonly #one = scopeOne();

      inspectAll() {
        return [inspect(this.#s), inspect(this.#set), inspect(this.#map), inspect(this.#one)];
      }

      mount() {
        return scope();
      }

      dispose() {
        this.#s.dispose();
        this.#set.dispose();
        this.#map.dispose();
        this.#one.dispose();
      }
    }

    class SubSearchBox extends SearchBox {}

    class CtorBox {
      readonly s: OwnedScope<BaseScope>;
      constructor() {
        this.s = scope();
      }
    }

    function createFeature() {
      return scope();
    }

    const createArrow = () => scope();

    const box = new SearchBox();
    const [sSnap, setSnap, mapSnap, oneSnap] = box.inspectAll();
    expect(sSnap.name).toBe("SearchBox");
    expect(setSnap.name).toBe("SearchBox");
    expect(mapSnap.name).toBe("SearchBox");
    expect(oneSnap.name).toBe("SearchBox");

    // Repeated inspect() hits cached name & createdAt
    expect(box.inspectAll()[0].name).toBe("SearchBox");
    expect(box.inspectAll()[0].createdAt).toBe(sSnap.createdAt);

    const mounted = box.mount();
    expect(inspect(mounted).name).toBe("SearchBox.mount");
    mounted.dispose();
    box.dispose();

    // Subclass field uses definition-site class name
    const sub = new SubSearchBox();
    expect(sub.inspectAll()[0].name).toBe("SearchBox");
    sub.dispose();

    // Constructor-created scope
    const ctorBox = new CtorBox();
    expect(inspect(ctorBox.s).name).toBe("CtorBox");
    ctorBox.s.dispose();

    // Named function & arrow function
    const fnScope = createFeature();
    const arrowScope = createArrow();
    expect(inspect(fnScope).name).toBe("createFeature");
    expect(inspect(arrowScope).name).toBe("createArrow");

    // Explicit name overrides inferred name
    function namedWithExplicit() {
      return scope({ name: "ExplicitName" });
    }
    const explicit = namedWithExplicit();
    expect(inspect(explicit).name).toBe("ExplicitName");
    explicit.dispose();

    // Disposed error uses inferred name & lazily formatted disposedAt
    fnScope.dispose();
    expect(inspect(fnScope).disposedAt).toBeDefined();
    expect(inspect(fnScope).disposedAt).toBe(inspect(fnScope).disposedAt);
    expect(() => fnScope.use(() => {})).toThrow('Cannot use disposed scope "createFeature".');

    arrowScope.dispose();
  });

  it("handles non-V8 stack fallbacks and unparseable frames", () => {
    const origCapture = Error.captureStackTrace;
    try {
      // Fallback without Error.captureStackTrace
      (Error as { captureStackTrace?: unknown }).captureStackTrace = undefined;
      class CustomScope extends AbstractScope {}
      class FallbackBox {
        readonly s = scope();
        readonly m = scopeMap();
        readonly c = new CustomScope();
      }
      const fb = new FallbackBox();
      expect(inspect(fb.s).name).toBe("FallbackBox");
      expect(inspect(fb.m).name).toBe("FallbackBox");
      expect(inspect(fb.c).name).toBe("FallbackBox");
      fb.s.dispose();
      fb.m.dispose();
      fb.c.dispose();
      expect(inspect(fb.s).disposedAt).toBeDefined();

      // Synthetic stack formats via captureStackTrace stub
      const mockStack = (stack: string) => {
        Error.captureStackTrace = (err: { stack?: string }) => {
          err.stack = stack;
        };
        const s = scope();
        const name = inspect(s).name;
        s.dispose();
        return name;
      };

      expect(mockStack("Error\n    at <anonymous> (file.ts:1:1)")).toBeUndefined();
      expect(mockStack("Error\n    at <instance_members_initializer> (file.ts:1:1)")).toBeUndefined();
      expect(mockStack("Error")).toBeUndefined();
      expect(mockStack("createWidget@https://example.com/app.js:10:2")).toBe("createWidget");
      expect(mockStack("anonymous@https://example.com/app.js:10:2")).toBeUndefined();
      expect(mockStack("@https://example.com/app.js:10:2")).toBeUndefined();
    } finally {
      Error.captureStackTrace = origCapture;
    }
  });

  it("inspects, nests, infers caller names, and tracks leaks for AbstractScope subclasses", () => {
    class DomScope extends AbstractScope {
      register(fn: () => void) {
        return this.use(fn);
      }
    }

    class AppDomScope extends DomScope {}

    class Panel {
      readonly s = new DomScope();
      mount() {
        return new AppDomScope();
      }
    }

    const panel = new Panel();
    const mounted = panel.mount();
    expect(inspect(panel.s).name).toBe("Panel");
    expect(inspect(panel.s).kind).toBe("scope");
    expect(inspect(mounted).name).toBe("Panel.mount");

    const root = scope({ name: "App" });
    const child = root.use(new DomScope({ name: "DomChild" }));
    child.register(() => {});
    expect(formatTree(root)).toBe(["App (scope) [alive, size=1]", "└── DomChild (scope) [alive, size=1]"].join("\n"));

    let leaked: OwnedScope<BaseScope> | undefined;
    const report = trackLeaks(() => {
      leaked = new DomScope({ name: "LeakedDom" });
    });
    expect(report.leaks).toHaveLength(1);
    expect(report.text).toContain("LeakedDom (scope)");

    leaked?.dispose();
    mounted.dispose();
    panel.s.dispose();
    root.dispose();
  });
});
