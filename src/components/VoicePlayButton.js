import React, { useEffect, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { TouchableOpacity, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { Audio } from 'expo-av';
import { useTheme } from '../context/ThemeContext';

// Same play/pause-a-signed-url pattern as ChatScreen's own VoiceBubble,
// pulled out here so it can be reused on Profile (preview your own
// voice intro) and ViewProfile (play someone else's) without a third
// copy of the same Audio.Sound lifecycle handling.
export default function VoicePlayButton({ getUrl, label: labelProp, style, iconSize = 18 }) {
  const { t } = useLanguage();
  const label = labelProp ?? t('ui.smallParts.voiceMessage');
  const { colors } = useTheme();
  const [sound, setSound] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);

  async function togglePlay() {
    if (playing && sound) {
      await sound.pauseAsync();
      setPlaying(false);
      return;
    }

    if (sound) {
      await sound.playAsync();
      setPlaying(true);
      return;
    }

    setLoading(true);
    try {
      const url = await getUrl();
      if (!url) return;

      const { sound: newSound } = await Audio.Sound.createAsync(
        { uri: url },
        { shouldPlay: true },
        (status) => {
          if (status.didJustFinish) {
            setPlaying(false);
            newSound.setPositionAsync(0);
          }
        }
      );
      setSound(newSound);
      setPlaying(true);
    } catch (e) {
      // Leave sound/playing as-is (both still null/false) so the button
      // falls back to its plain play icon and the next tap retries
      // cleanly, instead of getting stuck showing a spinner forever.
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    return () => {
      if (sound) sound.unloadAsync();
    };
  }, [sound]);

  return (
    <TouchableOpacity
      style={[styles.button, style]}
      onPress={togglePlay}
      activeOpacity={0.85}
      accessibilityLabel={t(playing ? 'ui.smallParts.playingTapToPauseA11y' : 'ui.smallParts.tapToPlayA11y', { label })}
      accessibilityRole="button"
    >
      {loading ? (
        <ActivityIndicator size="small" color={colors.primaryText} />
      ) : (
        <Text style={{ fontSize: iconSize }}>{playing ? '⏸' : '▶️'}</Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: { justifyContent: 'center', alignItems: 'center' },
});
