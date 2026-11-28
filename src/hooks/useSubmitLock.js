// B3 (owner, 2026-11-28): one synchronous submit lock per handler (see utils/creationRequest.js createSubmitLock). Taken
// on the first line of the handler, before any await, so a second tap in the same frame or during a slow screening /
// network call does nothing. React state (`submitting`) only disables the button after a re-render: too late.
import { useRef } from 'react';
import { createSubmitLock } from '../utils/creationRequest';

export default function useSubmitLock() {
  return useRef(createSubmitLock()).current;
}
