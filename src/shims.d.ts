export {};

declare global {
  interface D1Meta {
    changes?: number;
    last_row_id?: number;
    duration?: number;
    rows_read?: number;
    rows_written?: number;
  }

  interface D1Result<T = unknown> {
    results: T[];
    success: boolean;
    meta: D1Meta;
  }

  interface D1PreparedStatement {
    bind(...values: unknown[]): D1PreparedStatement;
    first<T = unknown>(colName?: string): Promise<T | null>;
    all<T = unknown>(): Promise<D1Result<T>>;
    run<T = unknown>(): Promise<D1Result<T>>;
    raw<T = unknown[]>(): Promise<T[]>;
  }

  interface D1Database {
    prepare(query: string): D1PreparedStatement;
    batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
    exec(query: string): Promise<{ count: number; duration: number }>;
  }

  interface Fetcher {
    fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  }

  interface ScheduledController {
    scheduledTime: number;
    cron?: string;
  }

  interface ExecutionContext {
    waitUntil(promise: Promise<unknown>): void;
    passThroughOnException?(): void;
  }

  interface ExportedHandler<EnvType = unknown> {
    fetch?: (
      request: Request,
      env: EnvType,
      ctx?: ExecutionContext
    ) => Response | Promise<Response>;
    scheduled?: (
      controller: ScheduledController,
      env: EnvType,
      ctx: ExecutionContext
    ) => void | Promise<void>;
  }
}
