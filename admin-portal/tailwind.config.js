/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        card: '0 6px 24px -6px rgba(15, 23, 42, 0.08)',
        elevated: '0 16px 40px -12px rgba(15, 23, 42, 0.14)',
      },
    },
  },
  plugins: [],
};
