import type { Item } from '@portfolio/platform';

export const BACKUP_FORMAT = 'portfolio-tracker-local-backup';

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  items: Item[];
}

/** Everything the local store holds (transactions, prices, settings); provider keys are never part of it. */
export const createBackup = (items: readonly Item[], exportedAt: Date = new Date()): BackupFile => ({
  format: BACKUP_FORMAT,
  version: 1,
  exportedAt: exportedAt.toISOString(),
  items: [...items],
});

const isItem = (value: unknown): value is Item =>
  typeof value === 'object' && value !== null && typeof (value as Item).PK === 'string' && typeof (value as Item).SK === 'string';

/** The items of a backup file; throws an Error with a message fit for the screen when the file is not one of ours. */
export function parseBackup(text: string): Item[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This is not a backup file (it is not valid JSON).');
  }
  const file = data as Partial<BackupFile> | null;
  if (file?.format !== BACKUP_FORMAT) throw new Error('This file is not a Portfolio Tracker backup.');
  if (file.version !== 1) throw new Error(`Unsupported backup version ${String(file.version)}.`);
  if (!Array.isArray(file.items) || !file.items.every(isItem)) throw new Error('The backup file is damaged: its items are malformed.');
  return file.items;
}

export function backupFileName(at: Date = new Date()): string {
  return `portfolio-tracker-backup-${at.toISOString().slice(0, 10)}.json`;
}
