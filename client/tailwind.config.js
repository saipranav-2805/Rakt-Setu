/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'system-ui', 'sans-serif'],
        sans: ['"Instrument Sans"', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'Helvetica', 'Arial', 'sans-serif']
      },
      colors: {
        // dusk is the page, night-2 the cards on it, night the darker wells inside cards.
        dusk: '#36121C',
        night: { DEFAULT: '#2A0A12', 2: '#3F1220', line: '#622738' },
        blush: { DEFAULT: '#F6E7E2', muted: '#D7B3AC' },
        plasma: { DEFAULT: '#F4C15D', deep: '#8A5A00' },
        haem: { DEFAULT: '#FF3B4E', deep: '#E8283C' },
        saline: '#F4F7F9',
        crimson: {
          DEFAULT: '#8A1F3D',
          dark: '#5E1230',
          action: '#A32640'
        },
        ink: {
          DEFAULT: '#1B1F2A',
          muted: '#4B5563'
        },
        canvas: '#F8F5F4',
        surface: '#FFFFFF',
        'border-soft': '#E5DEDC',
        'border-input': '#CFC4C1',
        demo: {
          DEFAULT: '#F2B53C',
          ink: '#2B1A00'
        },
        blood: {
          50: '#fff1f2',
          100: '#ffe4e6',
          200: '#fecdd3',
          300: '#fda4af',
          400: '#fb7185',
          500: '#f43f5e',
          600: '#e11d48',
          700: '#be123c',
          800: '#9f1239',
          900: '#881337',
          950: '#4c0519'
        }
      }
    }
  },
  plugins: []
};
