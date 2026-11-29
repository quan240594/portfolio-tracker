import type { LocalRuntime } from './types';

let current: LocalRuntime | undefined;

/** The running local backend; only defined in local-data mode, once it has started. */
export const getLocalRuntime = (): LocalRuntime | undefined => current;

export function setLocalRuntime(runtime: LocalRuntime | undefined): void {
  current = runtime;
}
