import * as ImagePicker from 'expo-image-picker';
import { supabase } from './supabase';
import { readMediaForUpload } from './mediaForUpload';

export async function pickChatPhoto() {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo library access is needed to send a photo.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    quality: 0.7,
    allowsEditing: false,
  });

  if (result.canceled || !result.assets?.[0]) return null;
  return result.assets[0];
}

const MAX_CHAT_VIDEO_SECONDS = 30;

export async function pickChatVideo() {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo library access is needed to send a video.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Videos,
    quality: 0.7,
    videoMaxDuration: MAX_CHAT_VIDEO_SECONDS,
  });

  if (result.canceled || !result.assets?.[0]) return null;
  return result.assets[0];
}

export async function uploadChatPhoto(userId, uri) {
  const media = await readMediaForUpload(uri);
  if (!media) throw new Error('Could not read the selected photo. Please try again.');
  const path = `${userId}/${Date.now()}.${media.ext}`;

  const { error } = await supabase.storage
    .from('chat-media')
    .upload(path, media.bytes, { contentType: media.contentType });

  if (error) throw error;
  return path;
}

export async function uploadChatVideo(userId, uri) {
  const media = await readMediaForUpload(uri, { video: true });
  if (!media) throw new Error('Could not read the selected video. Please try again.');
  const path = `${userId}/${Date.now()}.mov`;

  const { error } = await supabase.storage
    .from('chat-media')
    .upload(path, media.bytes, { contentType: media.contentType });

  if (error) throw error;
  return path;
}

export async function getSignedChatMediaUrl(path) {
  const { data, error } = await supabase.storage.from('chat-media').createSignedUrl(path, 3600);
  if (error) {
    console.error('getSignedChatMediaUrl error', error);
    return null;
  }
  return data.signedUrl;
}