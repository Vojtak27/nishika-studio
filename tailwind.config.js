/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './assets/js/**/*.js'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'sans-serif'] },
      colors: {
        darkroom: '#121214',
        panel: '#1c1c20',
        panelLight: '#26262c',
        kodak: '#f59e0b',
        kodakHover: '#d97706',
        anchor: '#ef4444'
      }
    }
  },
  plugins: []
};
