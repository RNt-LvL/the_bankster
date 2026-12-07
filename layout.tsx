import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";
import { WalletProvider } from "./providers";

export const metadata: Metadata = {
  title: "the bankster",
  description: "A secure business workspace and read-only TON wallet experience"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
