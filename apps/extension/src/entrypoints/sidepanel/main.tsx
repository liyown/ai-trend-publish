import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../assets/app.css";
import { SidepanelApp } from "./App.tsx";
import { applyDocumentLanguage } from "../../i18n/index.ts";

applyDocumentLanguage();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SidepanelApp />
  </StrictMode>,
);
