/**
 * The palette and text styles every email shares. They live outside the
 * layout component file so that module exports only the component and Fast
 * Refresh can keep its state.
 */
export const brand = {
  name: "Starter",
  accent: "#0f766e",
  ink: "#0f172a",
  muted: "#64748b",
  border: "#e2e8f0",
  canvas: "#f1f5f9",
} as const;

export const textStyles = {
  heading: {
    color: brand.ink,
    fontSize: "24px",
    fontWeight: 700,
    letterSpacing: "-0.02em",
    lineHeight: "32px",
    margin: "0 0 16px",
  },
  paragraph: {
    color: "#334155",
    fontSize: "15px",
    lineHeight: "24px",
    margin: "0 0 16px",
  },
  muted: {
    color: brand.muted,
    fontSize: "13px",
    lineHeight: "20px",
    margin: "0 0 16px",
  },
  button: {
    backgroundColor: brand.accent,
    borderRadius: "8px",
    color: "#ffffff",
    display: "inline-block",
    fontSize: "14px",
    fontWeight: 600,
    padding: "12px 20px",
    textDecoration: "none",
  },
} as const;
