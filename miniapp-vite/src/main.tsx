import React from "react";
import { createRoot } from "react-dom/client";
import Home from "../../app/page";
import { WalletProvider } from "../../app/providers";
import "../../app/globals.css";

const root = document.getElementById("root");
if (!root) throw new Error("BANKSTER_ROOT_ELEMENT_MISSING");

createRoot(root).render(
  <WalletProvider>
    <Home />
  </WalletProvider>
);
