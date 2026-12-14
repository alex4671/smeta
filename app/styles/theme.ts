import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  colorsTuple,
  createTheme,
  Drawer,
  Input,
  Modal,
  NavLink,
  Paper,
  PasswordInput,
  Select,
  Switch,
  Tabs,
  TabsTab,
  Text,
  TextInput,
  Title,
  virtualColor,
} from "@mantine/core";

import switchClasses from "./Switch.module.css";
import { brandDark, brandLight } from "./colors";

/**
 * `adaptive` is a virtual color: every shade Mantine derives from it is the
 * same value, black in light mode and white in dark mode. Mantine builds the
 * `light` and `subtle` variants from shades 1, 2 and 9, so a light-variant
 * button rendered with the default (adaptive) color comes out black-on-black
 * in light mode, and a subtle one goes black-on-black on hover. Derive those
 * variants from the surface tints instead; filled and outline still use the
 * adaptive palette.
 */
// const variantColorResolver: typeof defaultVariantColorsResolver = (input) => {
//   const color = input.color ?? input.theme.primaryColor;
//   const colors = defaultVariantColorsResolver({ ...input, color });

//   if (color !== "adaptive") {
//     return colors;
//   }

//   const text =
//     "light-dark(var(--mantine-color-black), var(--mantine-color-white))";
//   const hover =
//     "light-dark(var(--mantine-color-gray-2), var(--mantine-color-dark-4))";

//   if (input.variant === "light") {
//     return {
//       ...colors,
//       background:
//         "light-dark(var(--mantine-color-gray-1), var(--mantine-color-dark-5))",
//       hover,
//       color: text,
//     };
//   }

//   if (input.variant === "subtle") {
//     return { ...colors, hover, color: text };
//   }

//   return colors;
// };

export const theme = createTheme({
  // variantColorResolver,
  fontFamily: '"Figtree Variable", sans-serif',
  headings: { fontFamily: '"Figtree Variable", sans-serif' },
  colors: {
    "brand-light": brandLight,
    "brand-dark": brandDark,
    // `adaptive` and `reverse` below point at these two palettes. Mantine
    // resolves a virtual color through `theme.colors`, so without an entry
    // here it generates no `--mantine-color-adaptive-*` variables and every
    // inverted surface (toasts, checkbox ticks) silently loses its fill.
    white: colorsTuple("#FFFFFF"),
    black: colorsTuple("#000000"),
    brand: virtualColor({
      name: "brand",
      dark: "brand-dark",
      light: "brand-light",
    }),
    adaptive: virtualColor({
      name: "adaptive",
      dark: "white",
      light: "black",
    }),
    reverse: virtualColor({
      name: "reverse",
      dark: "black",
      light: "white",
    }),
  },
  // Shade 8 in light and 7 in dark are the designer's base color: #0f766e and
  // #2dd4bf. The shade also sets the filled, outline and text shade of every
  // other Mantine color.
  primaryShade: { light: 8, dark: 7 },
  primaryColor: "brand",
  cursorType: "pointer",

  // Mantine's default luminance threshold (0.3): the bright #2dd4bf of the
  // dark scheme is light enough to need dark labels, and a higher threshold
  // would put white text on it.
  autoContrast: true,
  luminanceThreshold: 0.3,
  defaultRadius: "sm",
  components: {
    Checkbox: Checkbox.extend({
      defaultProps: {
        iconColor: "reverse",
      },
    }),
    Switch: Switch.extend({
      defaultProps: {
        withThumbIndicator: false,
      },
      classNames: switchClasses,
    }),
    Title: Title.extend({
      defaultProps: {
        c: "bright",
      },
    }),
    Text: Text.extend({
      defaultProps: {
        c: "bright",
      },
    }),
    NavLink: NavLink.extend({
      defaultProps: {
        c: "bright",
      },
    }),
    // An icon button next to a 36px input is 36px too, so a row of controls
    // shares one baseline. Mantine's own default is 28px.
    ActionIcon: ActionIcon.extend({
      defaultProps: {
        size: "input-sm",
      },
    }),
    Button: Button.extend({
      // classNames: buttonClasses,
      defaultProps: {
        fw: "500",
        loaderProps: { type: "dots" },
        // autoContrast: true,
      },
    }),
    Badge: Badge.extend({
      defaultProps: {
        radius: "sm",
        variant: "filled",
      },
      vars: (_theme, props) => {
        if ((!props.variant || props.variant === "filled") && props.color) {
          return {
            root: {
              "--badge-color": "var(--mantine-color-white)",
            },
          };
        }

        if (!props.variant || props.variant === "white") {
          return {
            root: {
              "--badge-color": "black",
            },
          };
        }

        return {
          root: {},
        };
      },
    }),
    // Input: Input.extend({
    //   classNames: inputClasses,
    // }),
    InputWrapper: Input.Wrapper.extend({
      defaultProps: {
        fw: "500",
        inputWrapperOrder: ["label", "input", "description", "error"],
      },
    }),
    // Input: Input.extend({
    //   styles: (_theme, props) => {
    //     console.log("theme", _theme);

    //     return {};
    //   },
    // }),
    TextInput: TextInput.extend({
      defaultProps: {
        withAsterisk: false,
      },
    }),
    PasswordInput: PasswordInput.extend({
      defaultProps: {
        withAsterisk: false,
        visibilityToggleButtonProps: {
          "aria-label": "Показать пароль",
          tabIndex: 0,
        },
      },
    }),
    Select: Select.extend({
      defaultProps: {
        // Mantine's Combobox defaults to `duration: 0`; match the Popover fade used elsewhere.
        comboboxProps: {
          transitionProps: { transition: "fade", duration: 150 },
        },
      },
    }),
    Anchor: Anchor.extend({
      defaultProps: {
        c: "bright",
      },
      styles: {
        root: {
          textUnderlineOffset: "4px",
          textDecorationThickness: "2px",
        },
      },
    }),
    Card: Card.extend({
      defaultProps: {
        bg: "var(--mantine-color-body)",
      },
    }),
    Tabs: Tabs.extend({
      // defaultProps: {
      //   color: "red",
      // },
      styles: (_theme, props) => {
        return {
          tab: {
            color:
              props.variant === "pills"
                ? "adaptive"
                : "var(--mantine-color-reverse)",
          },
        };
      },
    }),
    TabsTab: TabsTab.extend({
      defaultProps: {
        fw: 500,
      },
    }),
    // ToolbarToggleItem: ToolbarToggleItem.extend({
    //   defaultProps: { c: "adaptive" },
    // }),
    Paper: Paper.extend({
      // styles: (theme, props) => ({
      //   root: { backgroundColor: props.lts ? "red" : "blue" },
      // }),
      defaultProps: {
        // bg: "red",
      },
    }),
    Modal: Modal.extend({
      styles: {
        content: {
          backgroundColor:
            "light-dark(var(--mantine-color-body), var(--mantine-color-dark-6))",
        },
        header: {
          backgroundColor:
            "light-dark(var(--mantine-color-body), var(--mantine-color-dark-6))",
        },
      },
    }),
    Drawer: Drawer.extend({
      styles: {
        content: {
          backgroundColor:
            "light-dark(var(--mantine-color-body), var(--mantine-color-dark-6))",
        },
        header: {
          backgroundColor:
            "light-dark(var(--mantine-color-body), var(--mantine-color-dark-6))",
        },
      },
    }),
  },
});
