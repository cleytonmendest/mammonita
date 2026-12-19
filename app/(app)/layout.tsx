import { Suspense } from "react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LancarComCadastros } from "./_moldura/lancar-com-cadastros";
import { BarraDoTopo, MenuDoApp } from "./_moldura/menu";

// As telas de quem já entrou: menu lateral no computador, gaveta no celular.
// As de acesso (entrar, código, senha) ficam fora, sem menu.
export default function LayoutDoApp({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <SidebarProvider>
        <MenuDoApp />
        <div className="relative flex w-full min-w-0 flex-1 flex-col">
          <BarraDoTopo />
          {children}
          <Suspense fallback={null}>
            <LancarComCadastros />
          </Suspense>
        </div>
      </SidebarProvider>
    </TooltipProvider>
  );
}
