import type { Metadata } from "next";
import { Inter, Inter_Tight, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";
import { Header } from "@/components/Header";
import { Providers } from "./providers";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-inter-tight", display: "swap" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-jetbrains", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Handshake Send", template: "%s · Handshake Send" },
  description: "Confirmation of Payee for stablecoin payments on QDay Aevum testnet.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${jetbrains.variable}`}>
      <body>
        <Providers>
          <Header />
          {children}
          <footer className="site-foot">
            <div className="shell">
              <span>Handshake Send · QDay Aevum testnet · built on the Aevum Starter Kit (MIT)</span>
              <nav aria-label="Footer">
                <Link href="/docs">Docs</Link>
                <Link href="/setup">Setup</Link>
              </nav>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
