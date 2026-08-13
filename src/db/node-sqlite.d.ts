/**
 * Minimal ambient type declaration for Node's built-in `node:sqlite` module.
 *
 * `@types/node` in this repo (20.x) predates `node:sqlite`'s official type
 * definitions (added in @types/node 22.x+). node:sqlite itself is stable at
 * the Node version this repo's Jest runs under (Node 22.5+ / this repo's
 * Node 26). Rather than bump @types/node (out of scope for this task) this
 * declares only the shape actually used by nodeSqliteTestDriver.ts (TEST-ONLY
 * — see that file's header for why this exists instead of a mock).
 */
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(location: string);
    exec(sql: string): void;
    prepare(sql: string): {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      all(...params: unknown[]): any[];
      run(...params: unknown[]): unknown;
    };
    close(): void;
  }
}
