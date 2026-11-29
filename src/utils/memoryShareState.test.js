import { memoryShareState } from './memoryShareState';

const mine = { id: 's1', user_id: 'me' };
describe('memoryShareState (M7)', () => {
  test('only the poster gets a label, and only from the server state', () => {
    expect(memoryShareState({ id: 's1', user_id: 'other' }, 'me', { s1: { status: 'pending' } })).toBe(null);
    expect(memoryShareState(mine, 'me', {})).toBe(null);
    expect(memoryShareState(mine, null, { s1: { status: 'pending' } })).toBe(null);
  });
  test('pending = checking; ran out = retry; refused = not shared; approved = nothing', () => {
    expect(memoryShareState(mine, 'me', { s1: { status: 'pending', waitingForRetry: false } })).toBe('checking');
    expect(memoryShareState(mine, 'me', { s1: { status: 'pending', waitingForRetry: true } })).toBe('retry');
    expect(memoryShareState(mine, 'me', { s1: { status: 'refused' } })).toBe('notShared');
    expect(memoryShareState(mine, 'me', { s1: { status: 'approved' } })).toBe(null);
  });
});
