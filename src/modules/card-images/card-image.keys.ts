// Onde ficam as imagens dos cards no storage. A chave sai do id, entao nao precisa ser guardada:
// cards/<id>.webp (a grande) e cards/<id>-thumb.webp (a miniatura do verso e das listas).

// Caminho fora do prefixo /v1 (ver app.setup.ts): e a base das URLs das imagens.
export const CARD_IMAGE_FILES_PATH = 'uploads/cards';

export const CARD_IMAGE_THUMB_SUFFIX = '-thumb';

export function cardImageKey(id: string): string {
  return `cards/${id}.webp`;
}

export function cardImageThumbKey(id: string): string {
  return `cards/${id}${CARD_IMAGE_THUMB_SUFFIX}.webp`;
}
