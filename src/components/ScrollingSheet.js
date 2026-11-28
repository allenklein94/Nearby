// W4a (owner, 2026-11-28; launch blocker): every business bottom sheet scrolls. A sheet in a bottom-anchored overlay with no
// scroll container pushes its top (title, intro, first fields: Post Availability's REQUIRED Title) off a short window where
// nothing can reach it. This one container: never taller than SHEET_MAX_HEIGHT_RATIO of the window, everything inside
// scrolls (heading included), taps on fields/buttons work while the keyboard is up. Pair it with KeyboardSafeSheet (or the
// screen's KeyboardAvoidingView) for the keyboard. Web + app. Guard: components/scrollingSheet.test.js.
import React from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { sheetMaxHeight } from '../utils/sheetSize';

export default function ScrollingSheet({ style, contentContainerStyle, children, testID }) {
  const { height } = useWindowDimensions();
  return (
    <View style={[style, { maxHeight: sheetMaxHeight(height) }]} testID={testID}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={contentContainerStyle}
        showsVerticalScrollIndicator
      >
        {children}
      </ScrollView>
    </View>
  );
}
