// Link que abre o app Android já configurado, no formato intent:// do Chrome.
// O pacote vai no link, então só o app Mammonita recebe o token. Funciona no
// navegador do próprio celular, com o app instalado; o link não sai do aparelho.
export const PACOTE_ANDROID = "app.mammonita.captura";

export function linkDePareamento({ url, chave, token }: { url: string; chave: string; token: string }) {
  const parametros = new URLSearchParams({ url, chave, token });
  return `intent://parear?${parametros}#Intent;scheme=mammonita;package=${PACOTE_ANDROID};end`;
}
