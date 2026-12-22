/**
 * Sessao do PWA por cookie assinado.
 *
 * O token do app nunca vai para o JavaScript da pagina: o formulario de login
 * troca `APP_TOKEN` por um cookie HttpOnly, assinado com `COOKIE_KEY`. O
 * cookie carrega so a versao e a validade (`v1.<exp>.<assinatura>`), entao
 * rotacionar `COOKIE_KEY` invalida todas as sessoes.
 */

import type { Env } from "./env";
import { iguaisSeguro } from "./seguranca";

export const COOKIE_NOME = "habitos_sessao";
const TTL = 30 * 86400;
const VERSAO = "v1";

function b64url(bytes: Uint8Array): string {
  let texto = "";
  for (const b of bytes) texto += String.fromCharCode(b);
  return btoa(texto).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function deB64url(texto: string): Uint8Array {
  const base = texto.replace(/-/g, "+").replace(/_/g, "/");
  const comPad = base + "=".repeat((4 - (base.length % 4)) % 4);
  const bin = atob(comPad);
  const saida = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) saida[i] = bin.charCodeAt(i);
  return saida;
}

async function assinar(env: Env, dados: string): Promise<string> {
  const chave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.COOKIE_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const assinatura = await crypto.subtle.sign(
    "HMAC",
    chave,
    new TextEncoder().encode(dados)
  );
  return b64url(new Uint8Array(assinatura));
}

export async function criarSessao(
  env: Env,
  agora = Math.floor(Date.now() / 1000)
): Promise<string> {
  if (!env.COOKIE_KEY) throw new Error("COOKIE_KEY nao configurado");
  const dados = `${VERSAO}.${agora + TTL}`;
  return `${dados}.${await assinar(env, dados)}`;
}

export async function sessaoValida(
  env: Env,
  valor: string,
  agora = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!env.COOKIE_KEY) return false;
  const partes = valor.split(".");
  if (partes.length !== 3 || partes[0] !== VERSAO) return false;

  const exp = Number(partes[1]);
  if (!Number.isFinite(exp) || exp <= agora) return false;

  const esperado = await assinar(env, `${VERSAO}.${partes[1]}`);
  return iguaisSeguro(partes[2], esperado);
}

export function lerCookie(req: Request): string | null {
  const cabecalho = req.headers.get("cookie") ?? "";
  for (const pedaco of cabecalho.split(";")) {
    const [nome, ...resto] = pedaco.trim().split("=");
    if (nome === COOKIE_NOME) return resto.join("=");
  }
  return null;
}

/**
 * `Secure` so quando a conexao e https: em `wrangler dev` o navegador aceita
 * cookie sem TLS em localhost, mas em producao o cookie nunca sai sem TLS.
 */
export function cookieSessao(valor: string, seguro = true): string {
  const attrs = seguro ? "; SameSite=None; Secure" : "; SameSite=Lax";
  return `${COOKIE_NOME}=${valor}; Path=/; HttpOnly; Max-Age=${TTL}${attrs}`;
}

export function cookieLimpar(seguro = true): string {
  const attrs = seguro ? "; SameSite=None; Secure" : "; SameSite=Lax";
  return `${COOKIE_NOME}=; Path=/; HttpOnly; Max-Age=0${attrs}`;
}
