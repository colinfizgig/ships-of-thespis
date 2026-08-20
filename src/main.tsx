import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ThemeToggle } from "./components/ThemeToggle";
import "./styles.css";
import "./theatre.css";

async function boot() {
  // The static demo build has no server: a fetch shim answers /api/* in-page
  // and the chosen engine (WebLLM / local Ollama / own key) plays the model.
  if (import.meta.env.VITE_DEMO === "1") {
    await import("./demo/shim");
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
      <ThemeToggle />
    </StrictMode>,
  );
}

void boot();
