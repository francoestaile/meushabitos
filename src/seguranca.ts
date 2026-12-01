/**
 * Comparacao de segredos sem vazar tempo nem tamanho.
 *
 * Comparar com `===` permite, em teoria, descobrir o prefixo certo pelo tempo
 * de resposta. Aqui os dois lados viram SHA-256 (tamanho fixo) e a comparacao
 * percorre sempre 32 bytes.
 */
export async function iguaisSeguro(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const va = new Uint8Array(da);
  const vb = new Uint8Array(db);
  let dif = 0;
  for (let i = 0; i < va.length; i++) dif |= va[i] ^ vb[i];
  return dif === 0;
}
