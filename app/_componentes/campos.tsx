import { useSoLeitura } from "@/lib/app-instalavel/conexao";
import type { InputHTMLAttributes, SelectHTMLAttributes } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";

export function Campo({
  rotulo,
  dica,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { rotulo: string; dica?: string }) {
  const id = props.id ?? props.name;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} {...props} className="h-10 rounded-xl px-3" />
      {dica && <p className="text-xs text-muted-foreground">{dica}</p>}
    </div>
  );
}

export function Selecao({
  rotulo,
  dica,
  children,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & { rotulo: string; dica?: string }) {
  const id = props.id ?? props.name;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <NativeSelect
        id={id}
        {...props}
        className="w-full [&_select]:h-10 [&_select]:rounded-xl [&_select]:pl-3 [&_select]:text-base md:[&_select]:text-sm"
      >
        {children}
      </NativeSelect>
      {dica && <p className="text-xs text-muted-foreground">{dica}</p>}
    </div>
  );
}

export function Botao({ pendente, children }: { pendente: boolean; children: string }) {
  // Sem internet o botão fica desligado, mas não está esperando nada.
  const soLeitura = useSoLeitura();
  return (
    <Button type="submit" disabled={pendente || soLeitura} className="h-10 w-full rounded-xl text-sm">
      {pendente && !soLeitura ? "Aguarde…" : children}
    </Button>
  );
}

export function Erro({ mensagem }: { mensagem: string | null }) {
  if (!mensagem) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {mensagem}
    </p>
  );
}
