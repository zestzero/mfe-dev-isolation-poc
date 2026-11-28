import type { CSSProperties } from "react";
import { mark } from "./mark";

const card: CSSProperties = {
  background: "#fffdf8",
  border: "1px solid #e3dacb",
  borderLeft: "4px solid #b4532a",
  borderRadius: 12,
  padding: "16px 18px",
};

export default function Widget() {
  const feature = import.meta.env.VITE_FEATURE_NAME;
  return (
    <article data-remote="remote-a" style={card}>
      <p style={{ margin: 0, letterSpacing: "0.08em", textTransform: "uppercase", fontSize: 12, color: "#5c554c" }}>
        Remote A
      </p>
      <h2 style={{ margin: "6px 0 8px", fontSize: 22, fontWeight: 500 }}>Catalog</h2>
      <p style={{ margin: "0 0 8px" }}>
        Product list for this feature. The shell loads this module from the catalog remote&apos;s domain.
      </p>
      <p data-feature={feature} style={{ margin: "0 0 8px" }}>
        Checked out for {feature}
      </p>
      <p data-mark style={{ margin: 0, fontVariantNumeric: "tabular-nums" }}>
        mark:{mark}
      </p>
    </article>
  );
}
