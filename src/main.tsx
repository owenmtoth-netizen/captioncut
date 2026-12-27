import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { buildFontFaceCss } from "./data/fonts";
import "./styles.css";

// Caption and UI fonts are loaded from the site's own /fonts folder.
const fontStyle = document.createElement("style");
fontStyle.id = "captioncut-font-faces";
fontStyle.textContent = buildFontFaceCss(import.meta.env.BASE_URL);
document.head.appendChild(fontStyle);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
