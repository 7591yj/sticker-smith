import { createTheme } from "@mui/material/styles";
import { appTokens } from "../theme/appTokens";

export const appTheme = createTheme({
  palette: {
    mode: appTokens.colorScheme,
    primary: {
      main: appTokens.colors.primary,
      contrastText: appTokens.colors.text.contrast,
    },
    secondary: { main: "#8dc5ff" },
    background: {
      default: appTokens.colors.background.app,
      paper: appTokens.colors.background.surface,
    },
    text: {
      primary: appTokens.colors.text.primary,
      secondary: appTokens.colors.text.secondary,
    },
    divider: appTokens.colors.border.subtle,
    error: { main: appTokens.colors.error },
  },
  typography: {
    fontFamily: appTokens.typography.fontFamily,
    fontSize: appTokens.typography.fontSize,
  },
  shape: { borderRadius: appTokens.shape.radiusPx.panel },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        "html, body, #root": { height: "100%", margin: 0, padding: 0 },
        html: {
          colorScheme: appTokens.colorScheme,
          WebkitFontSmoothing: "antialiased",
          MozOsxFontSmoothing: "grayscale",
        },
        ":focus-visible": { outline: "2px solid #8dc5ff", outlineOffset: 2 },
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": {
            animationDuration: "0s !important",
            transitionDuration: "0s !important",
          },
        },
        body: { fontFamily: appTokens.typography.fontFamily },
        "*, *::before, *::after": { boxSizing: "border-box" },
      },
    },
    MuiTooltip: { defaultProps: { disableInteractive: true, enterDelay: 450 } },
    MuiSvgIcon: { styleOverrides: { root: { fontSize: 18 } } },
    MuiButtonBase: { defaultProps: { disableRipple: true } },
    MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
    MuiDialogTitle: {
      styleOverrides: { root: { fontSize: 16, fontWeight: 600 } },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          backgroundImage: "none",
          borderRadius: 9,
          border: "1px solid #48494d",
        },
        paperFullScreen: { borderRadius: 0, border: 0 },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          textTransform: "none",
          borderRadius: 5,
          fontWeight: 600,
          letterSpacing: 0,
          minHeight: 28,
          padding: "4px 10px",
          fontSize: 12.5,
          "&.Mui-focusVisible": {
            outline: "2px solid #8dc5ff",
            outlineOffset: 2,
          },
        },
      },
    },
    MuiIconButton: {
      styleOverrides: {
        sizeSmall: { padding: appTokens.shape.radiusPx.small },
      },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: { borderRadius: appTokens.shape.radius.control },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: { fontSize: appTokens.typography.fontSizes.bodyDefault },
      },
    },
  },
});
