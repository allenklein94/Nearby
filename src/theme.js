export const lightColors = {
  background: '#FFF8F3',
  surface: '#FFFFFF',
  surfaceElevated: '#FFEEE2',
  // Coral roles (owner F4 2026-12-04, revised 2026-12-05 "Option B": keep the original coral on buttons, with dark text;
  // WCAG AA everywhere; guard src/design/coralContrast.test.js):
  //   brand         = Nearby's identity coral, for decoration only (logo marks, gradients, glows).
  //   primary       = the coral FILL of actions (buttons, selected chips, my chat bubbles). Text and icons on it = onPrimary.
  //   onPrimary     = text/icons on a coral fill: dark, >= 4.5:1 on primary (also pressed at activeOpacity 0.85).
  //   primaryBorder = coral as a state line: selected outlines, switch tracks, focus rings: >= 3:1 on every surface.
  //   primaryText   = coral as text or an icon on a page (links, "→", selected tab labels): >= 4.5:1 on every surface,
  //                   including the coral tint primaryMuted.
  // Errors and destructive actions keep danger (a deeper red), never the action coral.
  brand: '#FF6B5B',
  primary: '#FF6B5B',
  onPrimary: '#140C0B',
  primaryBorder: '#E5533F',
  primaryText: '#C22424',
  primaryOnInverse: '#FF6B5B', // coral text on an inverted (textPrimary) banner, e.g. the Undo bar: 5.4:1
  primaryMuted: 'rgba(255, 107, 91, 0.12)',
  primaryMutedBorder: 'rgba(255, 107, 91, 0.35)', // decoration only: the edge of a coral-tinted card (never a state line)
  textPrimary: '#2D2420',
  textSecondary: '#6B5D54',
  textTertiary: '#A69B92',
  success: '#297950', // F4: was #2F8A5B (4.28:1 on white); now >= 4.6:1 on every light surface
  // Errors + destructive actions (2026-12-05): their own tokens, never the action coral. danger = error text / icons +
  // destructive outlines; dangerMuted = an error banner's tint; onDanger = text on a filled danger (count badge).
  danger: '#C62F3B',
  dangerBorder: '#C62F3B',
  dangerMuted: 'rgba(198, 47, 59, 0.10)',
  onDanger: '#FFFFFF',
  warning: '#9A6210',
  info: '#3B6EA5',
  expired: '#8A7F77',
  border: '#F0E0D4',
  // Item 112 follow-up (CLAUDE.md, "Surprise Mode could have its own
  // visual language"): a deliberate, small, contained addition -- a real
  // "locked/secret" register distinct from coral (the one primary-action
  // color per this app's own locked visual-system convention) so surprise
  // mode reads as visually different, not just a coral banner with
  // different text. Used only by surprise-mode-specific UI.
  // Women-only badge text (design-system D8): the badge keeps its pink identity (border + tint), the TEXT is darkened so it
  // passes 4.5:1 (#ec4899 at 11 pt was about 3.5:1 on the light background).
  womenOnlyText: '#BE185D',
  surprise: '#6C5CE7',
  surpriseMuted: 'rgba(108, 92, 231, 0.12)',
  // Item 128: the amber "in progress" text tone (Item 91's plan status, Item 123's "close"
  // countdown). One hardcoded #B8791F used to serve both modes -- 3.45:1 on the light background,
  // under AA. Per-mode tokens keep >= 4.5:1 in each appearance.
  inProgress: '#9A6210',
  // Offer travel (2026-10-09): the brief dim behind the offer as it emerges from the arrival signal.
  scrim: 'rgba(45, 36, 32, 0.16)',
  // Item 36 (2026-10-11): the weather card's quiet environmental wash (constants/weatherAtmosphere.js). Opaque, very close to
  // the surface, so text keeps AA on it (motionThemeContrast.test.js). Used only by the Home weather card.
  weatherSunWash: '#FFF3DE',
  weatherWetWash: '#EAF0F7',
  weatherColdWash: '#EEF2F7',
};

export const darkColors = {
  background: '#14141f',
  surface: '#1e1e30',
  surfaceElevated: '#262640',
  brand: '#ff4d6d',
  primary: '#ff4d6d',
  onPrimary: '#140C0B',
  primaryBorder: '#ff4d6d',
  primaryText: '#FC7383',
  primaryOnInverse: '#C22424', // on the white inverted banner: 5.9:1
  primaryMuted: 'rgba(255, 77, 109, 0.15)',
  primaryMutedBorder: 'rgba(255, 77, 109, 0.4)',
  textPrimary: '#ffffff',
  textSecondary: '#a8a8c0',
  textTertiary: '#6e6e8a',
  success: '#4ade80',
  // 2026-12-05: a red-orange, visibly apart from the pink dark coral (#ff4d6d) AND the coral link text (#FC7383): CIELAB
  // distance >= 30 from both (design/coralContrast.test.js); >= 4.7:1 on every dark surface. Was #f2555f (4.35:1 on raised
  // cards), then #ff5056 (same hue as the coral). Text on a filled danger = onDanger (dark), never white (3:1).
  danger: '#FF5A36',
  dangerBorder: '#FF5A36',
  dangerMuted: 'rgba(255, 90, 54, 0.14)',
  onDanger: '#140C0B',
  warning: '#E0A84A',
  info: '#6FA3E0',
  expired: '#8a8aa3',
  border: 'rgba(255, 255, 255, 0.08)',
  womenOnlyText: '#F472B6',
  surprise: '#9B8CFF',
  surpriseMuted: 'rgba(155, 140, 255, 0.18)',
  inProgress: '#E0A84A',
  scrim: 'rgba(0, 0, 0, 0.32)',
  weatherSunWash: '#29242F',
  weatherWetWash: '#1B2337',
  weatherColdWash: '#1F2638',
};

export const typography = {
  display: { fontSize: 34, fontWeight: '800', letterSpacing: -0.5 },
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.3 },
  headline: { fontSize: 20, fontWeight: '700' },
  // Design-system D1 (owner, 2026-11-28): the two sizes the app really uses as steps, plus a subhead. The whole text scale is
  // 34 / 26 / 20 / 18 / 16 / 15 / 14 / 13 / 12; nothing below 12 (guard: src/design/designSystemScale.test.js).
  subhead: { fontSize: 18, fontWeight: '700' },
  body: { fontSize: 16, fontWeight: '400', lineHeight: 22 },
  bodyBold: { fontSize: 16, fontWeight: '600' },
  secondary: { fontSize: 15, fontWeight: '400' },
  label: { fontSize: 14, fontWeight: '600' },
  caption: { fontSize: 13, fontWeight: '500' },
  small: { fontSize: 12, fontWeight: '400' },
};

// Tightened from the original scale (xs:4 sm:8 md:16 lg:24 xl:32
// xxl:48) — real user testing flagged noticeably more empty space
// than competitor apps. Since every screen consistently uses these
// tokens rather than hardcoded values, this one change cascades
// cleanly across the whole app instead of needing dozens of
// individual screen edits.
export const spacing = {
  xs: 4,
  sm: 6,
  md: 12,
  lg: 18,
  xl: 24,
  xxl: 36,
};

export const radius = {
  sm: 8,
  md: 14,
  lg: 20,
  full: 999,
};

export function getShadow(isDark) {
  return {
    card: {
      shadowColor: isDark ? '#000' : '#D4A88C',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.25 : 0.15,
      shadowRadius: 12,
      elevation: isDark ? 6 : 4,
    },
    button: {
      shadowColor: isDark ? darkColors.brand : lightColors.brand, // decoration: the brand coral glow
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.3 : 0.25,
      shadowRadius: 8,
      elevation: 4,
    },
  };
}

export const colors = lightColors;
export const shadow = getShadow(false);