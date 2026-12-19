"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  CalendarClock,
  CreditCard,
  History,
  Inbox,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Receipt,
  Shapes,
  Smartphone,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import { Suspense } from "react";
import { buttonVariants } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

type Tela = { href: string; rotulo: string; icone: LucideIcon };

const GRUPOS: { rotulo?: string; telas: Tela[] }[] = [
  {
    telas: [
      { href: "/", rotulo: "Painel", icone: LayoutDashboard },
      { href: "/caixa-de-entrada", rotulo: "Caixa de entrada", icone: Inbox },
      { href: "/despesas", rotulo: "Despesas", icone: Receipt },
      { href: "/movimentos", rotulo: "Movimentos", icone: ArrowLeftRight },
      { href: "/faturas", rotulo: "Faturas", icone: CreditCard },
      { href: "/contas-fixas", rotulo: "Contas fixas", icone: CalendarClock },
    ],
  },
  {
    rotulo: "Cadastros",
    telas: [
      { href: "/contas", rotulo: "Contas", icone: Landmark },
      { href: "/cartoes", rotulo: "Cartões", icone: WalletCards },
      { href: "/categorias", rotulo: "Categorias", icone: Shapes },
      { href: "/celular", rotulo: "Celular", icone: Smartphone },
    ],
  },
  {
    rotulo: "Conferir",
    telas: [{ href: "/historico", rotulo: "Histórico", icone: History }],
  },
];

const LANCAR = "/despesas#nova";

function aberta(caminho: string, href: string) {
  return href === "/" ? caminho === "/" : caminho === href || caminho.startsWith(`${href}/`);
}

// Em rota dinâmica (/contas/[id]) o caminho só existe na hora: a lista sai
// pronta sem a tela marcada, e a marcação chega logo depois.
function TelasComCaminho({ fechar }: { fechar: () => void }) {
  return <Telas caminho={usePathname()} fechar={fechar} />;
}

function Telas({ caminho, fechar }: { caminho: string | null; fechar: () => void }) {
  return GRUPOS.map((grupo, i) => (
    <SidebarGroup key={grupo.rotulo ?? i}>
      {grupo.rotulo && <SidebarGroupLabel>{grupo.rotulo}</SidebarGroupLabel>}
      <SidebarGroupContent>
        <SidebarMenu>
          {grupo.telas.map(({ href, rotulo, icone: Icone }) => (
            <SidebarMenuItem key={href}>
              <SidebarMenuButton asChild isActive={caminho !== null && aberta(caminho, href)} size="lg" className="rounded-full px-4">
                <Link href={href} onClick={fechar}>
                  <Icone />
                  <span>{rotulo}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  ));
}

export function MenuDoApp() {
  const { setOpenMobile } = useSidebar();
  // No celular o menu é uma gaveta: fecha ao escolher a tela.
  const fechar = () => setOpenMobile(false);

  return (
    <Sidebar>
      <SidebarHeader className="gap-4 p-4">
        <Link href="/" onClick={fechar} className="flex items-center gap-3 rounded-lg">
          <Image src="/icones/192.png" alt="" width={32} height={32} className="rounded-lg" />
          <span className="text-lg font-semibold tracking-tight">Mammonita</span>
        </Link>
        <Link
          href={LANCAR}
          onClick={fechar}
          className={cn(buttonVariants({ size: "lg" }), "h-11 justify-start gap-2 rounded-2xl px-4")}
        >
          <Plus className="size-5" />
          Nova despesa
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <Suspense fallback={<Telas caminho={null} fechar={fechar} />}>
          <TelasComCaminho fechar={fechar} />
        </Suspense>
      </SidebarContent>
      <SidebarFooter className="p-2 pb-4">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="rounded-full px-4">
              <Link href="/mfa/cadastrar" onClick={fechar}>
                <KeyRound />
                <span>Outro autenticador</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            {/* Sem internet o Sair continua ligado: ele apaga as telas salvas. */}
            <form action="/sair" method="post">
              <SidebarMenuButton type="submit" className="rounded-full px-4">
                <LogOut />
                <span>Sair</span>
              </SidebarMenuButton>
            </form>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

// No celular: o botão do menu e o nome, no alto de toda tela.
export function BarraDoTopo() {
  const { toggleSidebar } = useSidebar();
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-1 bg-background px-2 md:hidden">
      <button
        type="button"
        onClick={toggleSidebar}
        aria-label="Abrir o menu"
        className={cn(buttonVariants({ variant: "ghost", size: "icon-lg" }), "size-11 rounded-full")}
      >
        <Menu className="size-6" />
      </button>
      <Link href="/" className="text-lg font-semibold tracking-tight">
        Mammonita
      </Link>
    </header>
  );
}

// No celular, o atalho para lançar fica no canto, ao alcance do polegar.
export function BotaoDeLancar() {
  return (
    <Link
      href={LANCAR}
      aria-label="Nova despesa"
      className="fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-30 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-black/20 transition-transform active:scale-95 md:hidden"
    >
      <Plus className="size-7" />
    </Link>
  );
}
