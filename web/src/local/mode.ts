/** Runtime switch of the local-data mode: the GitHub Pages build is one bundle, so the choice lives in this browser's localStorage. */
export const LOCAL_FLAG_KEY = 'pt-local-data';

export function readLocalFlag(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): boolean {
  try {
    return storage?.getItem(LOCAL_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeLocalFlag(on: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): void {
  if (on) storage.setItem(LOCAL_FLAG_KEY, '1');
  else storage.removeItem(LOCAL_FLAG_KEY);
}
