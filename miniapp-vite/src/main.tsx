import React from "react";
import { createRoot } from "react-dom/client";
import { TonConnectUIProvider } from "@tonconnect/ui-react";
import Home from "../../app/page";
import "../../app/globals.css";

const root = document.getElementById("root");
if (!root) throw new Error("BANKSTER_ROOT_ELEMENT_MISSING");

// Telegram needs the app to mount immediately so Home can call WebApp.ready()
// on its first effect. Resolve the manifest from the current Serverless origin
// synchronously instead of waiting for a provider effect that initially renders null.
const manifestUrl = new URL("/tonconnect-manifest.json", window.location.origin).toString();

createRoot(root).render(
  <TonConnectUIProvider manifestUrl={manifestUrl}>
    <Home />
  </TonConnectUIProvider>
);
