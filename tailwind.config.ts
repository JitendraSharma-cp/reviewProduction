import type { Config } from "tailwindcss";
import colors from "tailwindcss/colors";

// One palette for every screen. The existing gray / green / red classes are remapped here, so the whole app takes the new look
// without every page being touched: gray is the cool slate scale, green is emerald, red is rose.
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        gray: colors.slate,
        green: colors.emerald,
        red: colors.rose,
        brand: colors.indigo,
        ink: { 950: "#070b17", 900: "#0b1020", 800: "#111833", 700: "#1b2447", 600: "#2a3563" },
      },
      fontFamily: { sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"] },
      boxShadow: {
        card: "0 1px 2px rgba(15, 23, 42, 0.04), 0 1px 3px rgba(15, 23, 42, 0.06)",
        pop: "0 10px 30px -10px rgba(15, 23, 42, 0.25)",
      },
      keyframes: {
        "drawer-in": { from: { transform: "translateX(-100%)" }, to: { transform: "translateX(0)" } },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
      },
      animation: { "drawer-in": "drawer-in 220ms cubic-bezier(0.22, 1, 0.36, 1)", "fade-in": "fade-in 180ms ease-out" },
    },
  },
  plugins: [],
};
export default config;
