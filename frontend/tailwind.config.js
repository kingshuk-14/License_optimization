/** @type {import('tailwindcss').Config} */
// v1.6: the Tailwind palette is mapped onto SAP Horizon theming parameters (CSS variables published by
// UI5 Web Components), so every utility class follows the active theme (sap_horizon / sap_horizon_dark).
const v = name => ({ opacityValue }) =>
  opacityValue === undefined || opacityValue === '1' ? `var(${name})` : `color-mix(in srgb, var(${name}) calc(${opacityValue} * 100%), transparent)`

const neutral = {
  50: v('--sapBackgroundColor'), 100: v('--sapNeutralBackground'), 200: v('--sapList_BorderColor'), 300: v('--sapGroup_ContentBorderColor'),
  400: v('--sapContent_NonInteractiveIconColor'), 500: v('--sapContent_LabelColor'), 600: v('--sapContent_LabelColor'), 700: v('--sapTextColor'),
  800: v('--sapTitleColor'), 900: v('--sapTitleColor'), 950: v('--sapTitleColor'),
}
const informative = {
  50: v('--sapList_SelectionBackgroundColor'), 100: v('--sapInformationBackground'), 200: v('--sapInformationBorderColor'), 300: v('--sapInformationBorderColor'),
  400: v('--sapInformativeColor'), 500: v('--sapBrandColor'), 600: v('--sapBrandColor'), 700: v('--sapLinkColor'), 800: v('--sapInformativeTextColor'), 900: v('--sapInformativeTextColor'),
}
const negative = {
  50: v('--sapErrorBackground'), 100: v('--sapErrorBackground'), 200: v('--sapErrorBorderColor'), 300: v('--sapErrorBorderColor'),
  400: v('--sapNegativeElementColor'), 500: v('--sapNegativeElementColor'), 600: v('--sapNegativeTextColor'), 700: v('--sapNegativeTextColor'), 800: v('--sapNegativeTextColor'), 900: v('--sapNegativeTextColor'),
}
const positive = {
  50: v('--sapSuccessBackground'), 100: v('--sapSuccessBackground'), 200: v('--sapSuccessBorderColor'), 300: v('--sapSuccessBorderColor'),
  400: v('--sapPositiveElementColor'), 500: v('--sapPositiveElementColor'), 600: v('--sapPositiveTextColor'), 700: v('--sapPositiveTextColor'), 800: v('--sapPositiveTextColor'), 900: v('--sapPositiveTextColor'),
}
const critical = {
  50: v('--sapWarningBackground'), 100: v('--sapWarningBackground'), 200: v('--sapWarningBorderColor'), 300: v('--sapWarningBorderColor'),
  400: v('--sapCriticalElementColor'), 500: v('--sapCriticalElementColor'), 600: v('--sapCriticalTextColor'), 700: v('--sapCriticalTextColor'), 800: v('--sapCriticalTextColor'), 900: v('--sapCriticalTextColor'),
}
const indication = {
  50: v('--sapNeutralBackground'), 100: v('--sapNeutralBackground'), 200: v('--sapIndicationColor_7'), 300: v('--sapIndicationColor_7'),
  400: v('--sapIndicationColor_7'), 500: v('--sapIndicationColor_7'), 600: v('--sapIndicationColor_7'), 700: v('--sapIndicationColor_7'), 800: v('--sapIndicationColor_7'), 900: v('--sapIndicationColor_7'),
}

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"72"', '"72full"', 'ui-sans-serif', 'system-ui', '"Segoe UI"', 'Roboto', 'Arial', 'sans-serif'],
        mono: ['"72Mono"', '"72Monofull"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        slate: neutral, gray: neutral, sky: informative, blue: informative, rose: negative, red: negative,
        emerald: positive, green: positive, amber: critical, orange: critical, violet: indication, indigo: indication, fuchsia: indication, purple: indication,
      },
      backgroundColor: { white: v('--sapGroup_ContentBackground') },
      borderColor: { white: v('--sapGroup_ContentBackground') },
    }
  },
  plugins: []
}
