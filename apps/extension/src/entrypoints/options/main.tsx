import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../assets/app.css";
import { OptionsApp } from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OptionsApp />
  </StrictMode>,
);
