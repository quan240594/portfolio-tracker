import { Buffer } from 'buffer/';

/** The CSV parser of the importer (csv-parse) is written for Node and uses the global `Buffer`; browsers have none. Import this module first. */
globalThis.Buffer ??= Buffer as unknown as typeof globalThis.Buffer;
