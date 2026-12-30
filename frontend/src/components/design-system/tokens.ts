export interface ColorToken {
  name: string;
  variable: string;
  hex: string;
  role: string;
  textHex: string;
  contrastNote: string;
}

export const CORE_PALETTE_TOKENS: readonly ColorToken[] = [
  {
    name: "Porcelain",
    variable: "--background",
    hex: "#FAF9F6",
    role: "Primary page canvas",
    textHex: "#191A22",
    contrastNote: "16.6:1 with Deep Ink",
  },
  {
    name: "Electric Blue",
    variable: "--primary",
    hex: "#283DF5",
    role: "Purposeful primary accent & CTA",
    textHex: "#FFFFFF",
    contrastNote: "6.4:1 with White",
  },
  {
    name: "Deep Ink",
    variable: "--foreground",
    hex: "#191A22",
    role: "Primary typography & selective contrast bands",
    textHex: "#FAF9F6",
    contrastNote: "16.6:1 on Porcelain",
  },
  {
    name: "Soft Electric Tint",
    variable: "--accent",
    hex: "#DCE3FF",
    role: "Focus halos, active accents & subtle backing",
    textHex: "#191A22",
    contrastNote: "13.3:1 with Deep Ink",
  },
  {
    name: "Document White",
    variable: "--card",
    hex: "#FFFFFF",
    role: "Cards, specimens, checklists & dialogs",
    textHex: "#191A22",
    contrastNote: "17.3:1 with Deep Ink",
  },
];

export const SURFACE_AND_RULE_TOKENS: readonly ColorToken[] = [
  {
    name: "Recessed Tray",
    variable: "--secondary",
    hex: "#F2F0EA",
    role: "Workbench tray & muted surfaces",
    textHex: "#191A22",
    contrastNote: "15.1:1 with Deep Ink",
  },
  {
    name: "Electric Wash",
    variable: "--status-info-bg",
    hex: "#F1F4FF",
    role: "Subtle highlighted bands & callouts",
    textHex: "#283DF5",
    contrastNote: "5.8:1 with Electric Blue",
  },
  {
    name: "Hairline Rule",
    variable: "--border",
    hex: "#E4E1D9",
    role: "Standard structural borders",
    textHex: "#505364",
    contrastNote: "Subtle divider",
  },
  {
    name: "Strong Rule",
    variable: "--input",
    hex: "#CFCBC0",
    role: "Form inputs & emphasized paper edges",
    textHex: "#191A22",
    contrastNote: "Crisp field boundary",
  },
  {
    name: "Muted Ink",
    variable: "--muted-foreground",
    hex: "#505364",
    role: "Body secondary copy & descriptions",
    textHex: "#FFFFFF",
    contrastNote: "7.5:1 on Porcelain",
  },
];

export const SEMANTIC_STATUS_TOKENS = [
  {
    name: "Ready / Success",
    fg: "#0D7A56",
    bg: "#ECFDF5",
    border: "#A7E3C9",
    contrast: "5.1:1",
    usage: "Passed checks & verified records",
  },
  {
    name: "Warning / Review",
    fg: "#8F5306",
    bg: "#FFFBEB",
    border: "#F5D082",
    contrast: "5.8:1",
    usage: "Minor variance, unconfirmed rules, or low legibility",
  },
  {
    name: "Blocking / Error",
    fg: "#B91C1C",
    bg: "#FEF2F2",
    border: "#F5B7B7",
    contrast: "6.0:1",
    usage: "Missing mandatory files, expiry, or critical conflicts",
  },
  {
    name: "Info / Processing",
    fg: "#283DF5",
    bg: "#F1F4FF",
    border: "#DCE3FF",
    contrast: "5.8:1",
    usage: "Active verification, citations & guidance",
  },
] as const;

export const SPACING_TOKENS = [
  { token: "1", px: "4px", use: "Tight badge/icon gap" },
  { token: "2", px: "8px", use: "Control internal gap" },
  { token: "3", px: "12px", use: "Stacked field spacing" },
  { token: "4", px: "16px", use: "Compact card padding" },
  { token: "6", px: "24px", use: "Standard card & panel padding" },
  { token: "8", px: "32px", use: "Major section internal spacing" },
  { token: "12", px: "48px", use: "Editorial rhythm gaps" },
] as const;

export const RADIUS_TOKENS = [
  { name: "xs", value: "4px", use: "Badges & rule tags" },
  { name: "sm", value: "8px", use: "Buttons, inputs & checklist rows" },
  { name: "md", value: "10px", use: "Sub-panels & artifacts" },
  { name: "lg", value: "12px", use: "Cards & dialogs" },
  { name: "xl", value: "16px", use: "Workbench shell frames" },
] as const;

export const MOTION_TOKENS = [
  { name: "fast", value: "140ms", curve: "cubic-bezier(0.22, 1, 0.36, 1)", use: "Hover, press & focus feedback" },
  { name: "base", value: "220ms", curve: "cubic-bezier(0.22, 1, 0.36, 1)", use: "Expandable guidance & overlays" },
  { name: "slow", value: "360ms", curve: "cubic-bezier(0.22, 1, 0.36, 1)", use: "Progress fills & sheet transitions" },
] as const;
