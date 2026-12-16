// The few Node APIs the build plugins use. The project has no @types/node
// (the app never runs in Node except under Vitest), so they are declared here.

declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
  export function readdirSync(path: string, options: { recursive: true }): string[];
  export function statSync(path: string): { isFile(): boolean };
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
  export const sep: string;
}
