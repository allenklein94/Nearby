import React, { useState } from 'react';
import { TextInput, Platform } from 'react-native';
import { growHeight } from '../utils/growingInput';

// A multi-line TextInput that grows with its text up to `maxHeight` (rule: utils/growingInput.js). Same props as TextInput.
// Native and web both report the content height through onContentSizeChange. On iOS the reported height excludes the
// padding, on web (react-native-web reads the textarea's scrollHeight) it includes it.
export default function GrowingTextInput({ minHeight = 70, maxHeight = 260, verticalPadding = 0, style, onContentSizeChange, ...rest }) {
  const [height, setHeight] = useState(minHeight);
  return (
    <TextInput
      {...rest}
      multiline
      scrollEnabled={height >= maxHeight}
      textAlignVertical="top"
      style={[style, { minHeight, height }]}
      onContentSizeChange={(e) => {
        const pad = Platform.OS === 'web' ? 0 : verticalPadding;
        setHeight(growHeight(e?.nativeEvent?.contentSize?.height, { min: minHeight, max: maxHeight, padding: pad }));
        onContentSizeChange?.(e);
      }}
    />
  );
}
