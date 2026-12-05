// One look per button state (owner, 2026-11-21): a primary action is coral with dark text (colors.primary + colors.onPrimary); a disabled
// one is a muted grey, never a paler coral or a pale category colour, so "can't tap yet" never looks like "tap me" and a
// pale colour never looks disabled. Visual only: every button keeps its own `disabled` prop, action, placement and text.
// Applied to the button's container: `style={[styles.submit, disabledExpr && disabledButtonStyle(colors)]}`.
export function disabledButtonStyle(colors) {
  return { backgroundColor: colors.textTertiary, borderColor: colors.textTertiary, opacity: 0.55 };
}

// One full-width primary button (owner, 2026-11-28, design-system D2): every block CTA (Next, Publish, Save, Send request,
// Join, Continue...) has the same pill, height and padding; spread it into the button's style and keep the colour there
// (`{ ...PRIMARY_BUTTON, backgroundColor: colors.primary }`). Compact row actions (send arrows, Approve, inline links)
// keep their own smaller size. 48 pt high = above the 44 pt minimum touch target.
export const PRIMARY_BUTTON = {
  paddingVertical: 14,
  minHeight: 48,
  borderRadius: 999,
  alignItems: 'center',
  justifyContent: 'center',
};

// One pressed look for every tap target, app + website (owner, 2026-12-05): the control fades to PRESSED_OPACITY while held:
// visible feedback that keeps its label readable (a coral button's dark label stays >= 4.5:1 pressed, light and dark;
// design/coralContrast.test.js). The defaults of React Native's and react-native-web's TouchableOpacity are patched to this
// value (patches/, guard design/pressedFeedback.test.js), so a TouchableOpacity needs no activeOpacity prop; a Pressable
// uses pressedStyle().
export const PRESSED_OPACITY = 0.85;
export function pressedStyle(pressed, disabled = false) {
  return pressed && !disabled ? { opacity: PRESSED_OPACITY } : null;
}
