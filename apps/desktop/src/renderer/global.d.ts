/// <reference types="vite/client" />

// Ambient declaration so shared extension components referencing guarded `chrome.*`
// checks typecheck cleanly inside the Electron renderer workspace.
declare const chrome: {
  runtime: {
    getURL: (path: string) => string;
  };
  tabs: {
    create: (options: { url: string }) => Promise<unknown>;
    query: (queryInfo: unknown) => Promise<Array<{ id?: number; url?: string }>>;
  };
  scripting: {
    executeScript: (injection: unknown) => Promise<Array<{ result?: unknown }>>;
  };
};
