// Owner decisions 2026-11-28 (20270439 orientation, 20270440 birthday): both are private by default and the database
// enforces it. The app shows a switch only when the server has the column (the own-profile read is select *): before the
// migration is live the switch would claim a privacy the server doesn't give yet, so it's left out.
export const SHARING_SWITCH_COLUMNS = Object.freeze(['sexual_orientation_visible', 'share_birthday_with_connections']);

export function sharingSwitchValue(profileRow, column) {
  if (!profileRow || !Object.prototype.hasOwnProperty.call(profileRow, column)) return null;
  return profileRow[column] === true;
}
