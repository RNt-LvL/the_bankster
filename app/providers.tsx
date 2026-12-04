"use client";

import { useEffect, useState } from "react";
import { TonConnectUIProvider } from "@tonconnect/ui-react";

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [manifestUrl, setManifestUrl] = useState<string | null>(null);

  useEffect(() => {
    setManifestUrl(new URL("/tonconnect-manifest.json", window.location.origin).toString());
  }, []);

  // Wait for the browser origin so the wallet never receives a placeholder manifest URL.
  if (!manifestUrl) return null;

  return <TonConnectUIProvider manifestUrl={manifestUrl}>{children}</TonConnectUIProvider>;
}
