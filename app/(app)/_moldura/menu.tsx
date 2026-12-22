"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  Bot,
  CalendarClock,
  CreditCard,
  History,
  Inbox,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Shapes,
  ShoppingBag,
  Smartphone,
  Target,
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
      { href: "/metas", rotulo: "Metas", icone: Target },
      { href: "/compras", rotulo: "Compras", icone: ShoppingBag },
    ],
  },
  {
    rotulo: "Cadastros",
    telas: [
      { href: "/contas", rotulo: "Contas", icone: Landmark },
      { href: "/cartoes", rotulo: "Cartões", icone: WalletCards },
      { href: "/categorias", rotulo: "Categorias", icone: Shapes },
      { href: "/celular", rotulo: "Celular", icone: Smartphone },
      { href: "/ia", rotulo: "IA", icone: Bot },
    ],
  },
  {
    rotulo: "Conferir",
    telas: [{ href: "/historico", rotulo: "Histórico", icone: History }],
  },
];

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
      {/* Lançar fica no botão + do canto, em toda tela. */}
      <SidebarHeader className="p-4">
        <Link href="/" onClick={fechar} className="flex items-center gap-3 rounded-lg">
          <Image src="/icones/192.png" alt="" width={32} height={32} className="rounded-lg" />
          <span className="text-lg font-semibold tracking-tight">Mammonita</span>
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
