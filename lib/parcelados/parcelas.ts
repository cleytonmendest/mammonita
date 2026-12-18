import { formatarValor } from "@/lib/contas/valor";

// Número de parcelas digitado: vazio é à vista (1). Até 99, como no banco.
export function lerParcelas(texto: string): number | null {
  const limpo = texto.trim().replace(/x$/i, "");
  if (limpo === "") return 1;
  if (!/^\d{1,2}$/.test(limpo)) return null;
  const parcelas = Number(limpo);
  return parcelas >= 1 && parcelas <= 99 ? parcelas : null;
}

// Divide o total em partes iguais, com os centavos que sobram na 1ª parcela,
// como a função salvar_parcelamento no banco.
export function dividir(total: number, parcelas: number): number[] {
  const centavos = Math.round(total * 100);
  const base = Math.floor(centavos / parcelas);
  const primeira = centavos - base * (parcelas - 1);
  return Array.from({ length: parcelas }, (_, k) => (k === 0 ? primeira : base) / 100);
}

// "em 6x de R$ 100,00", "em 3x de R$ 33,33 (a 1ª de R$ 33,34)" ou só "em 6x"
// quando as parcelas foram ajustadas uma a uma.
export function resumoDasParcelas(valores: number[]): string {
  const [primeira, ...resto] = valores;
  const n = valores.length;
  if (resto.length === 0) return `em 1x de ${formatarValor(primeira)}`;
  const outras = resto[0];
  if (resto.some((v) => v !== outras)) return `em ${n}x`;
  if (primeira === outras) return `em ${n}x de ${formatarValor(outras)}`;
  return `em ${n}x de ${formatarValor(outras)} (a 1ª de ${formatarValor(primeira)})`;
}
