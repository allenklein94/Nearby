import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { supabase, functionUrl } from './supabase';
import { functionFetch } from './functionFetch';

// The server streams the file and ends it with "complete": true (export-data, 2026-12-12). A download cut off by a failure
// mid-stream (or a dropped connection) lacks it: never saved or shared as if it were the whole export.
export const EXPORT_COMPLETE_TAIL = '"complete": true\n}';
export function isCompleteExport(text) {
  return typeof text === 'string' && text.trimEnd().endsWith(EXPORT_COMPLETE_TAIL);
}

export async function requestDataExport() {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('No active session.');

  const response = await functionFetch(functionUrl('export-data'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    throw new Error('Could not generate your data export. Please try again.');
  }

  const jsonText = await response.text().catch(() => null);
  if (!isCompleteExport(jsonText)) {
    throw new Error('Could not generate your data export. Please try again.');
  }
  const fileUri = FileSystem.documentDirectory + `nearby-data-export-${Date.now()}.json`;
  await FileSystem.writeAsStringAsync(fileUri, jsonText);

  // The file holds all of the person's data (and 7-day file links): it lives on the phone only while the share sheet is open,
  // then it is deleted, also when sharing fails or isn't available (Round 6, 2026-12-12). A copy the person saved elsewhere
  // through the share sheet is theirs.
  try {
    const isAvailable = await Sharing.isAvailableAsync();
    if (!isAvailable) {
      throw new Error('Sharing is not available on this device.');
    }
    await Sharing.shareAsync(fileUri, {
      mimeType: 'application/json',
      dialogTitle: 'Your Nearby Data Export',
    });
  } finally {
    await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
  }
}