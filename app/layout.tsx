import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { AppInstalavel } from "./_componentes/app-instalavel";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Mammonita",
  description: "Controle de gastos pessoal",
  icons: { apple: "/icones/apple-180.png" },
  appleWebApp: { title: "Mammonita" },
};

// A barra do sistema acompanha o fundo da página (globals.css).
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f3f5" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0e0f" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased [color-scheme:light_dark]`}
    >
      <body className="min-h-full flex flex-col">
        <Suspense fallback={null}>
          <AppInstalavel />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
