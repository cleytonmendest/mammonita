import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// O botão de voltar para a lista, no topo das telas de cadastro e de edição.
export function Voltar({ href, rotulo }: { href: string; rotulo: string }) {
  return (
    <Link href={href} className={cn(buttonVariants({ variant: "outline" }), "h-10 rounded-full px-4")}>
      <ChevronLeft aria-hidden />
      {rotulo}
    </Link>
  );
}
