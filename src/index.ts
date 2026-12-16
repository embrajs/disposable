/**
 * Full usage guide and AI agent reference: `node_modules/@embra/disposable/llms.txt`.
 *
 * @packageDocumentation
 */

export { AbstractScope, scope } from "./scope";
export { scopeMap } from "./scope-map";
export { scopeOne } from "./scope-one";
export { scopeSet } from "./scope-set";
export { interval, timeout } from "./timers";
export { toDisposable } from "./to-disposable";
export type {
  BaseScope,
  DisposableLike,
  Disposer,
  IDisposable,
  ManagedDisposer,
  OwnedScope,
  Scope,
  ScopeKind,
  ScopeMap,
  ScopeOne,
  ScopeOptions,
  ScopeSet,
} from "./types";
export { dispose, isDisposable } from "./utils";
