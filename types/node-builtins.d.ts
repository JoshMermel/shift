declare module 'node:fs' {
  export interface BufferLike extends Uint8Array {
    toString(encoding?: string, start?: number, end?: number): string;
    readUInt32BE(offset: number): number;
  }
  export function existsSync(path: string | URL): boolean;
  export function readdirSync(path: string | URL): string[];
  export function statSync(path: string | URL): { isDirectory(): boolean };
  export function readFileSync(path: string | URL, encoding: 'utf8' | 'utf-8'): string;
  export function readFileSync(path: string | URL): BufferLike;
  export function writeFileSync(path: string | URL, data: string | Uint8Array, encoding?: string): void;
}

declare module 'node:path' {
  export function join(...paths: string[]): string;
  export function relative(from: string, to: string): string;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string | Uint8Array): this;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: string): Hash;
}
