/** @type {import('tailwindcss').Config} */

// 配色取自品牌图标：海军蓝为底，青绿为强调色
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#040B16',
          900: '#071527',
          800: '#0B2A4A',
          700: '#123A63',
        },
        teal: {
          300: '#5EEAD4',
          400: '#2DD4BF',
          500: '#19B5B0',
          600: '#0E9488',
        },
        ice: '#E6F7F7',
      },
      fontFamily: {
        sans: ['Inter', 'PingFang SC', 'Microsoft YaHei', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'SFMono-Regular', 'Consolas', 'Menlo', 'monospace'],
      },
      animation: {
        'fade-up': 'fadeUp .35s ease-out both',
        'eq': 'eq 1s ease-in-out infinite',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'none' },
        },
        eq: {
          '0%, 100%': { transform: 'scaleY(.35)' },
          '50%': { transform: 'scaleY(1)' },
        },
      },
    },
  },
  plugins: [],
};
