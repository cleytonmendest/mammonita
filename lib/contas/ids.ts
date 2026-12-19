// Id de cadastro vindo da URL: só um uuid chega ao banco, que recusaria o resto
// com erro em vez de "não encontrado".
export function ehUuid(texto: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(texto);
}
