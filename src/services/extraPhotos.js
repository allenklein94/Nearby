import * as ImagePicker from 'expo-image-picker';
import { Alert } from 'react-native';
import { supabase, functionUrl } from './supabase';
import { readMediaForUpload } from './mediaForUpload';
import { functionFetch } from './functionFetch';
import { PROFILE_PHOTO_URL_LIFETIME_S } from './photos';

// Same camera-or-library choice as the main profile photo picker,
// wrapped inside this single function so ProfileScreen doesn't need
// any changes to get it.
export async function pickExtraPhoto() {
  return new Promise((resolve, reject) => {
    Alert.alert(
      'Add a Photo',
      '',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        {
          text: 'Take Photo',
          onPress: async () => {
            try {
              const asset = await takePhotoWithCamera();
              resolve(asset);
            } catch (e) {
              reject(e);
            }
          },
        },
        {
          text: 'Choose from Library',
          onPress: async () => {
            try {
              const asset = await pickFromLibrary();
              resolve(asset);
            } catch (e) {
              reject(e);
            }
          },
        },
      ],
      { cancelable: true, onDismiss: () => resolve(null) }
    );
  });
}

async function takePhotoWithCamera() {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Camera access is needed to take a photo.');
  }

  const result = await ImagePicker.launchCameraAsync({
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.8,
  });

  if (result.canceled) return null;
  return result.assets[0];
}

async function pickFromLibrary() {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo library access is needed to choose a photo.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.8,
  });

  if (result.canceled) return null;
  return result.assets[0];
}

export async function getExtraPhotos(userId) {
  const { data, error } = await supabase
    .from('profile_photos')
    .select('*')
    .eq('user_id', userId)
    .order('position', { ascending: true });

  if (error || !data) return [];

  const withUrls = await Promise.all(
    data.map(async (photo) => {
      const { data: signedData } = await supabase.storage
        .from('profile-photos')
        .createSignedUrl(photo.photo_url, PROFILE_PHOTO_URL_LIFETIME_S);
      return { ...photo, signedUrl: signedData?.signedUrl ?? null };
    })
  );

  return withUrls;
}

export async function uploadExtraPhoto(userId, asset, position) {
  const media = await readMediaForUpload(asset.uri);
  if (!media) throw new Error('Could not read the selected photo. Please try a different one.');
  const path = `${userId}/extra-${Date.now()}.${media.ext}`;

  const { error: uploadError } = await supabase.storage
    .from('profile-photos')
    .upload(path, media.bytes, { contentType: media.contentType, cacheControl: String(PROFILE_PHOTO_URL_LIFETIME_S) });

  if (uploadError) throw uploadError;

  const { data: newRow, error: insertError } = await supabase
    .from('profile_photos')
    .insert({ user_id: userId, photo_url: path, position, photo_verified: false })
    .select()
    .single();

  if (insertError) throw insertError;

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;

  functionFetch(functionUrl('moderate-photo'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ extraPhotoId: newRow.id }),
  }).catch((err) => console.error('moderate-photo trigger failed', err));

  return newRow;
}

export async function deleteExtraPhoto(photoId, photoUrl) {
  await supabase.storage.from('profile-photos').remove([photoUrl]);
  const { error } = await supabase.from('profile_photos').delete().eq('id', photoId);
  if (error) throw error;
}

// The server swaps the two photos (20270349): each keeps its own screening result, which only the screening service
// sets. The old client version copied the flags itself; profile_photos never allowed that update, so it failed halfway.
export async function setAsMainPhoto(userId, extraPhotoId) {
  const { error } = await supabase.rpc('swap_main_photo', { extra_photo_id_param: extraPhotoId });
  if (error) throw error;
}
