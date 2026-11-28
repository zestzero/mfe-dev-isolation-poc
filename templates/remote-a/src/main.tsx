import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Widget from "./Widget";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

createRoot(root).render(
  <StrictMode>
    <div style={{ fontFamily: '"Liberation Sans", "DejaVu Sans", sans-serif', padding: 24 }}>
      <Widget />
    </div>
  </StrictMode>,
);
