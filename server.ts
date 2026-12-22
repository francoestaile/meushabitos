import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import worker from "./src/index";
import type { Env } from "./src/env";

const ROOT_DIR = process.cwd();
const PWA_DIR = path.resolve(ROOT_DIR, "pwa");
const MIGRATIONS_DIR = path.resolve(ROOT_DIR, "migrations");

function carregarEnvArquivo(arquivo: string): void {
  if (!fs.existsSync(arquivo)) return;
  const conteudo = fs.readFileSync(arquivo, "utf-8");
  for (const linhaBruta of conteudo.split(/\r?\n/)) {
    const linha = linhaBruta.trim();
    if (!linha || linha.startsWith("#")) continue;
    const eq = linha.indexOf("=");
    if (eq === -1) continue;
    const chave = linha.slice(0, eq).trim();
    let valor = linha.slice(eq + 1).trim();
    if (
      (valor.startsWith('"') && valor.endsWith('"')) ||
      (valor.startsWith("'") && valor.endsWith("'"))
    ) {
      valor = valor.slice(1, -1);
    }
    if (process.env[chave] === undefined) {
      process.env[chave] = valor;
    }
  }
}

carregarEnvArquivo(path.join(ROOT_DIR, ".env"));
carregarEnvArquivo(path.join(ROOT_DIR, ".dev.vars"));

const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";
const SQLITE_PATH = process.env.SQLITE_PATH || path.join(ROOT_DIR, ".data", "habitos.sqlite");

function criarBanco(arquivoBanco: string): DatabaseSync {
  if (arquivoBanco !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(arquivoBanco)), { recursive: true });
  }
  const db = new DatabaseSync(arquivoBanco);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  if (fs.existsSync(MIGRATIONS_DIR)) {
    const arquivos = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    const jaAplicada = db.prepare("SELECT 1 FROM _migrations WHERE name = ?");
    const registrar = db.prepare(
      "INSERT INTO _migrations (name, applied_at) VALUES (?, ?)"
    );

    for (const nome of arquivos) {
      if (jaAplicada.get(nome)) continue;
      const sql = fs
        .readFileSync(path.join(MIGRATIONS_DIR, nome), "utf-8")
        .replace(/^\uFEFF/, "");
      db.exec("BEGIN");
      try {
        db.exec(sql);
        registrar.run(nome, Math.floor(Date.now() / 1000));
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw new Error(`Falha ao aplicar migration ${nome}: ${String(err)}`);
      }
    }
  }

  return db;
}

function normalizarParametro(v: unknown): SQLInputValue {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (
    typeof v === "string" ||
    typeof v === "number" ||
    typeof v === "bigint" ||
    v instanceof Uint8Array
  ) {
    return v;
  }
  return String(v);
}

interface InternalStatement extends D1PreparedStatement {
  readonly __sql: string;
  readonly __params: SQLInputValue[];
}

function criarD1(db: DatabaseSync): D1Database {
  const temLinhas = (sql: string): boolean =>
    /^\s*(select|with|pragma)\b|\breturning\b/i.test(sql);

  const limparObjeto = <T>(row: Record<string, unknown>): T =>
    ({ ...row } as T);

  const criarStmt = (sql: string, params: SQLInputValue[] = []): InternalStatement => {
    const stmt: InternalStatement = {
      __sql: sql,
      __params: params,
      bind(...values: unknown[]) {
        return criarStmt(sql, values.map(normalizarParametro));
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const prepared = db.prepare(sql);
        const row = prepared.get(...params) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName !== undefined) {
          return (row[colName] ?? null) as T | null;
        }
        return limparObjeto<T>(row);
      },
      async all<T = unknown>(): Promise<D1Result<T>> {
        const prepared = db.prepare(sql);
        const rows = prepared.all(...params) as Record<string, unknown>[];
        return {
          success: true,
          results: rows.map((r) => limparObjeto<T>(r)),
          meta: { changes: 0 },
        };
      },
      async run<T = unknown>(): Promise<D1Result<T>> {
        const prepared = db.prepare(sql);
        if (temLinhas(sql)) {
          const rows = prepared.all(...params) as Record<string, unknown>[];
          return {
            success: true,
            results: rows.map((r) => limparObjeto<T>(r)),
            meta: { changes: rows.length },
          };
        }
        const info = prepared.run(...params);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
          },
        };
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        const prepared = db.prepare(sql);
        const rows = prepared.all(...params) as Record<string, unknown>[];
        return rows.map((r) => Object.values(r) as T);
      },
    };
    return stmt;
  };

  return {
    prepare(query: string): D1PreparedStatement {
      return criarStmt(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      db.exec("BEGIN");
      try {
        for (const s of statements) {
          const internal = s as InternalStatement;
          const prepared = db.prepare(internal.__sql);
          if (temLinhas(internal.__sql)) {
            const rows = prepared.all(...internal.__params) as Record<string, unknown>[];
            results.push({
              success: true,
              results: rows.map((r) => limparObjeto<T>(r)),
              meta: { changes: rows.length },
            });
          } else {
            const info = prepared.run(...internal.__params);
            results.push({
              success: true,
              results: [],
              meta: {
                changes: Number(info.changes ?? 0),
                last_row_id: Number(info.lastInsertRowid ?? 0),
              },
            });
          }
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return results;
    },
    async exec(query: string) {
      const inicio = Date.now();
      db.exec(query);
      return { count: 1, duration: Date.now() - inicio };
    },
  };
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".txt": "text/plain; charset=utf-8",
};

function criarAssets(): Fetcher {
  return {
    async fetch(input: string | URL | Request): Promise<Response> {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(urlStr, `http://localhost:${PORT}`);
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === "/") pathname = "/index.html";

      const candidate = path.resolve(PWA_DIR, `.${pathname}`);
      if (!candidate.startsWith(PWA_DIR + path.sep) && candidate !== PWA_DIR) {
        return new Response("Forbidden", { status: 403 });
      }

      let target = candidate;
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        if (!path.extname(pathname)) {
          target = path.join(PWA_DIR, "index.html");
        } else {
          return new Response("Not Found", { status: 404 });
        }
      }

      const ext = path.extname(target).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
      const data = fs.readFileSync(target);
      const cacheControl =
        pathname.startsWith("/assets/")
          ? "public, max-age=86400"
          : "no-cache";

      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          "content-type": contentType,
          "cache-control": cacheControl,
        },
      });
    },
  };
}

function obterCookieKey(): string {
  if (process.env.COOKIE_KEY) return process.env.COOKIE_KEY;
  if (SQLITE_PATH === ":memory:") {
    return crypto.randomBytes(32).toString("hex");
  }
  const keyFile = path.join(path.dirname(path.resolve(SQLITE_PATH)), ".cookie_key");
  if (fs.existsSync(keyFile)) {
    const saved = fs.readFileSync(keyFile, "utf-8").trim();
    if (saved) return saved;
  }
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(keyFile, generated, { mode: 0o600 });
  return generated;
}

const sqliteDb = criarBanco(SQLITE_PATH);
const appToken = process.env.APP_TOKEN || "";
const localDevOpen = !appToken && process.env.NODE_ENV !== "production";

const env: Env = {
  DB: criarD1(sqliteDb),
  ASSETS: criarAssets(),
  TIMEZONE: process.env.TIMEZONE || "America/Sao_Paulo",
  WATER_TARGET: process.env.WATER_TARGET || "2500",
  WATER_TAP_GUARD_SECONDS: process.env.WATER_TAP_GUARD_SECONDS || "60",
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || "",
  TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET || "",
  APP_TOKEN: appToken,
  COOKIE_KEY: obterCookieKey(),
  LOCAL_DEV_OPEN: localDevOpen,
};

async function lerCorpo(req: http.IncomingMessage): Promise<Uint8Array | undefined> {
  const method = (req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return undefined;
  return new Uint8Array(Buffer.concat(chunks));
}

const server = http.createServer(async (req, res) => {
  try {
    const forwardedProto = req.headers["x-forwarded-proto"];
    const proto =
      typeof forwardedProto === "string"
        ? forwardedProto.split(",")[0].trim()
        : "http";
    const host = req.headers.host || `localhost:${PORT}`;
    const url = `${proto}://${host}${req.url || "/"}`;

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) headers.append(key, item);
      } else {
        headers.set(key, value);
      }
    }

    const body = await lerCorpo(req);
    const webReq = new Request(url, {
      method: req.method || "GET",
      headers,
      body,
    });

    const webRes = await worker.fetch(webReq, env);

    res.statusCode = webRes.status;
    const setCookies =
      typeof webRes.headers.getSetCookie === "function"
        ? webRes.headers.getSetCookie()
        : [];
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") return;
      res.setHeader(key, value);
    });
    if (setCookies.length > 0) {
      res.setHeader("set-cookie", setCookies);
    }

    const buffer = Buffer.from(await webRes.arrayBuffer());
    res.end(buffer);
  } catch (err) {
    console.error("[server] erro:", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
    }
    res.end(
      JSON.stringify({
        erro: err instanceof Error ? err.message : "Erro interno",
      })
    );
  }
});

if (env.TELEGRAM_BOT_TOKEN) {
  setInterval(() => {
    const tasks: Promise<unknown>[] = [];
    const ctx: ExecutionContext = {
      waitUntil(promise) {
        tasks.push(promise);
      },
    };
    Promise.resolve(
      worker.scheduled({ scheduledTime: Date.now(), cron: "*/10 * * * *" }, env, ctx)
    )
      .then(() => Promise.allSettled(tasks))
      .catch((e) => console.error("[cron] erro:", e));
  }, 10 * 60 * 1000).unref();
}

server.listen(PORT, HOST, () => {
  console.log(`Hábitos server listening on http://${HOST}:${PORT}`);
  console.log(`SQLite database: ${SQLITE_PATH}`);
  if (localDevOpen) {
    console.log("APP_TOKEN not set: local preview auth bypass active (dev only).");
  }
});
