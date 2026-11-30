import type { Metadata } from "next";
import "./globals.css";
import { WalletProvider } from "./providers";

export const metadata: Metadata = {
  title: "THE BANKSTER — Digital Finance",
  description: "A digital asset dashboard for individuals and businesses."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><WalletProvider>{children}</WalletProvider></body></html>;
}
