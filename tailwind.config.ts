import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        // Driven by CSS variables so each restaurant's theme colors apply (see src/lib/theme.ts)
        brand: {
          DEFAULT: "rgb(var(--brand) / <alpha-value>)",
          dark: "rgb(var(--brand-dark) / <alpha-value>)",
        },
        blush: "rgb(var(--blush) / <alpha-value>)",
        cream: { DEFAULT: "#F5F7FD", deep: "#E7ECFA" },
        gold: "#C9A24B",
        ink: "#2A2233",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        serif: ["var(--font-serif)", "Georgia", "serif"],
      },
      keyframes: {
        // 150-200ms ease-out fades/slides; no bouncy "pop" and no full-screen flash
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "slide-up": { from: { opacity: "0", transform: "translateY(8px)" }, to: { opacity: "1", transform: "translateY(0)" } },
        "sheet-up": { from: { transform: "translateY(24px)", opacity: "0" }, to: { transform: "translateY(0)", opacity: "1" } },
        // staff alert: the 4px edge of a banner breathes while it is unhandled
        "edge-pulse": { "0%,100%": { opacity: "1" }, "50%": { opacity: "0.35" } },
        // loading placeholders: a soft light sweeping across
        shimmer: { "0%": { backgroundPosition: "100% 0" }, "100%": { backgroundPosition: "-100% 0" } },
        // cart bar rises from the bottom edge; its count bumps when it changes
        "bar-in": { from: { transform: "translateY(110%)", opacity: "0" }, to: { transform: "translateY(0)", opacity: "1" } },
        bump: { "0%,100%": { transform: "scale(1)" }, "40%": { transform: "scale(1.3)" } },
        // "order received" check mark: the circle pops in, the tick draws itself
        "pop-in": { from: { transform: "scale(.7)", opacity: "0" }, to: { transform: "scale(1)", opacity: "1" } },
        "draw-check": { from: { strokeDashoffset: "1" }, to: { strokeDashoffset: "0" } },
        // the current step's dot on the order timeline
        "dot-pop": { "0%": { transform: "scale(.5)" }, "60%": { transform: "scale(1.35)" }, "100%": { transform: "scale(1)" } },
        // a staff alert / table card that has just arrived: a blush wash that fades, and a brand-coloured ring that fades
        highlight: { from: { backgroundColor: "rgb(var(--blush) / 0.7)" } },
        "card-glow": { "0%": { boxShadow: "0 0 0 4px rgb(var(--brand) / 0.45)" }, "100%": { boxShadow: "0 0 0 0 rgb(var(--brand) / 0)" } },
        // the waiting screen: rings spread out from the logo, dots circle it, the logo floats
        ripple: { "0%": { transform: "scale(.55)", opacity: "0.55" }, "100%": { transform: "scale(1.9)", opacity: "0" } },
        orbit: { to: { transform: "rotate(360deg)" } },
        float: { "0%,100%": { transform: "translateY(0) scale(1)" }, "50%": { transform: "translateY(-8px) scale(1.04)" } },
        // the intro film drifts slowly outwards
        kenburns: { from: { transform: "scale(1.04)" }, to: { transform: "scale(1.14)" } },
        "text-rise": { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "translateY(0)" } },
      },
      animation: {
        ripple: "ripple 3.2s cubic-bezier(.2,.6,.3,1) infinite",
        orbit: "orbit 7s linear infinite",
        "orbit-slow": "orbit 12s linear infinite reverse",
        float: "float 3.4s ease-in-out infinite",
        kenburns: "kenburns 18s ease-in-out infinite alternate",
        "text-rise": "text-rise .6s ease-out .15s both",
        "fade-in": "fade-in .15s ease-out",
        "slide-up": "slide-up .2s ease-out",
        "sheet-up": "sheet-up .2s ease-out",
        "edge-pulse": "edge-pulse 1.6s ease-in-out infinite",
        shimmer: "shimmer 1.4s linear infinite",
        "bar-in": "bar-in .3s cubic-bezier(.2,.8,.2,1)",
        bump: "bump .3s ease-out",
        "pop-in": "pop-in .25s ease-out",
        "draw-check": "draw-check .45s ease-out .15s both",
        "dot-pop": "dot-pop .4s ease-out",
        // a staff alert slides in and shows a brief blush wash
        "alert-in": "slide-up .2s ease-out, highlight 1.8s ease-out",
        "card-glow": "card-glow 2.4s ease-out",
      },
    },
  },
  plugins: [],
};
export default config;
