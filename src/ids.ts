/**
 * IDs curtos e legiveis.
 *
 * O `checkin.id` viaja dentro de `callback_data`, que a Bot API limita a 64
 * bytes. Base32 sem vogais ambiguas da 12 caracteres para ~60 bits: nao colide
 * na pratica e cabe folgado junto com o codigo da acao.
 */

const ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // 32 simbolos, sem 0/1/O/I/L

export function novoId(prefixo: string, tamanho = 12): string {
  const bytes = crypto.getRandomValues(new Uint8Array(tamanho));
  let s = "";
  for (const b of bytes) s += ALFABETO[b % ALFABETO.length];
  return `${prefixo}_${s}`;
}
