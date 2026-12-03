import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";
import { WalletProvider } from "./providers";

export const metadata: Metadata = {
  title: "THE BANKSTER — Digital Finance",
  description: "A digital asset dashboard for individuals and businesses."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" /><WalletProvider>{children}</WalletProvider></body></html>;
}
