import React from "react";
import { createRoot } from "react-dom/client";
import { TonConnectUIProvider } from "@tonconnect/ui-react";
import Home from "../../app/page";
import "../../app/globals.css";

// Signal Telegram before React and wallet-provider initialization. This lets the
// Telegram WebView dismiss its launch placeholder even if a later UI dependency fails.
type TelegramStartupBridge = { ready?: () => void; expand?: () => void };
const telegramWebApp = (window as Window & { Telegram?: { WebApp?: TelegramStartupBridge } }).Telegram?.WebApp;
try {
  telegramWebApp?.ready?.();
  telegramWebApp?.expand?.();
} catch (error) {
  console.warn("[telegram-startup] WebApp startup signal failed", error);
}

const root = document.getElementById("root");
if (!root) throw new Error("BANKSTER_ROOT_ELEMENT_MISSING");

// Telegram needs the app to mount immediately so Home can call WebApp.ready()
// on its first effect. Resolve the manifest from the current Serverless origin
// synchronously instead of waiting for a provider effect that initially renders null.
const manifestPath = window.location.origin === "https://bankster-cdn.onrender.com"
  ? "/tonconnect-render-manifest.json" : "/tonconnect-manifest.json";
const manifestUrl = new URL(manifestPath, window.location.origin).toString();

createRoot(root).render(
  <TonConnectUIProvider manifestUrl={manifestUrl}>
    <Home />
  </TonConnectUIProvider>
);
