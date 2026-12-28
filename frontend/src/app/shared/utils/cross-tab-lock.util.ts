/**
 * Runs `task` while no other tab of this app is running one with the same name.
 *
 * The Web Locks API only exists on https and localhost. When the app is opened
 * over plain http (LAN address) the task runs straight away, so callers must
 * still tolerate two tabs working at the same time.
 */
export function withCrossTabLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request(name, task) as Promise<T> : task();
}
