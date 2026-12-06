/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: { "dogica-pixel": ["Dogica Pixel", "monospace"] },
      // Control's small sizes: 12px and 11px (were 10px and 8.8px, too small to read)
      fontSize: { xxs: "0.75rem", xms: "0.6875rem" },
      colors: { monke: { bg: "#121212", card: "#181818", inner: "#2f2f2f", green: "#00FFB2" } },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
        'gradient-conic':
          'conic-gradient(from 180deg at 50% 50%, var(--tw-gradient-stops))',
      },
    },
  },
  plugins: [],
}
