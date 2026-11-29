import { BACKUP_FORMAT, backupFileName, createBackup, parseBackup } from './backup';
import { LOCAL_FLAG_KEY, readLocalFlag, writeLocalFlag } from './mode';

const ITEMS = [{ PK: 'USER#demo', SK: 'TXN#1', symbol: 'AAPL' }];

describe('backup file', () => {
  it('round-trips the items', () => {
    const text = JSON.stringify(createBackup(ITEMS, new Date('2026-11-29T10:00:00Z')));
    expect(JSON.parse(text)).toMatchObject({ format: BACKUP_FORMAT, version: 1, exportedAt: '2026-11-29T10:00:00.000Z' });
    expect(parseBackup(text)).toEqual(ITEMS);
  });

  it.each([
    ['not json', 'not valid JSON'],
    ['null', 'not a Portfolio Tracker backup'],
    [JSON.stringify({ format: 'something-else', version: 1, items: [] }), 'not a Portfolio Tracker backup'],
    [JSON.stringify({ format: BACKUP_FORMAT, version: 2, items: [] }), 'Unsupported backup version 2'],
    [JSON.stringify({ format: BACKUP_FORMAT, version: 1, items: [{ PK: 'x' }] }), 'malformed'],
    [JSON.stringify({ format: BACKUP_FORMAT, version: 1 }), 'malformed'],
  ])('refuses %s', (text, message) => {
    expect(() => parseBackup(text)).toThrow(message);
  });

  it('names the file after the day', () => {
    expect(backupFileName(new Date('2026-11-29T23:30:00Z'))).toBe('portfolio-tracker-backup-2026-11-29.json');
  });
});

describe('local-data switch', () => {
  it('is off until turned on, and off again after turning it off', () => {
    expect(readLocalFlag()).toBe(false);
    writeLocalFlag(true);
    expect(localStorage.getItem(LOCAL_FLAG_KEY)).toBe('1');
    expect(readLocalFlag()).toBe(true);
    writeLocalFlag(false);
    expect(readLocalFlag()).toBe(false);
  });

  it('reads as off when the storage is unavailable', () => {
    expect(readLocalFlag(undefined)).toBe(false);
    expect(readLocalFlag({ getItem: () => { throw new Error('denied'); } })).toBe(false);
  });
});
