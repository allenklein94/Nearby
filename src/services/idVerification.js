import * as ImagePicker from 'expo-image-picker';
import { supabase } from './supabase';
import { readMediaForUpload } from './mediaForUpload';

export async function takeVerificationPhoto() {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Camera access is needed for identity verification.');
  }

  const result = await ImagePicker.launchCameraAsync({
    allowsEditing: true,
    quality: 0.8,
  });

  if (result.canceled) return null;
  return result.assets[0];
}

async function uploadVerificationImage(userId, asset, label) {
  const media = await readMediaForUpload(asset.uri);
  if (!media) throw new Error('Could not read the photo. Please try again.');
  const path = `${userId}/${label}-${Date.now()}.${media.ext}`;

  const { error: uploadError } = await supabase.storage
    .from('id-verification')
    .upload(path, media.bytes, { contentType: media.contentType });

  if (uploadError) throw uploadError;
  return path;
}

// 20270400: new ID uploads are refused by the server until its retention + deletion lifecycle is turned on (an admin migration).
// false = refused (say so before any photo is taken); true = open; a database without the function (before 20270400) = open,
// as it is there today. A failed check never blocks: the server still refuses on its own.
export async function idVerificationAvailable() {
  const { data, error } = await supabase.rpc('id_verification_open');
  if (error) return true;
  return data !== false;
}

export function idVerificationPausedError() {
  const e = new Error('ID verification isn\'t available right now');
  e.hint = 'id_verification_paused';
  return e;
}

export async function submitVerification(userId, selfieAsset, idPhotoAsset) {
  if (!(await idVerificationAvailable())) throw idVerificationPausedError();
  const selfiePath = await uploadVerificationImage(userId, selfieAsset, 'selfie');
  const idPhotoPath = await uploadVerificationImage(userId, idPhotoAsset, 'id');

  const { error } = await supabase
    .from('id_verification_submissions')
    .insert({ user_id: userId, selfie_path: selfiePath, id_photo_path: idPhotoPath, status: 'pending' });

  if (error) throw error;
}

export async function getMyVerificationStatus(userId) {
  const { data, error } = await supabase
    .from('id_verification_submissions')
    .select('status, submitted_at')
    .eq('user_id', userId)
    .order('submitted_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('getMyVerificationStatus error', error);
    return null;
  }
  return data;
}