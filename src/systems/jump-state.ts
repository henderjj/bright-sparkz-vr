/** What the jump round the table (JumpSystem) tells the other systems that read the same stick. */
export const jumping = {
  /** The turning stick is pushed forward to pick a spot, so it neither turns the player nor changes a piece. */
  aiming: false,
  /** The hand whose stick it is, which points at the spots meanwhile. */
  side: 'left' as 'left' | 'right',
  /** The player was moved this frame: hands pulling them along let go. */
  landed: false,
  /** RoomWalkSystem has let this player in over the table while building: JumpSystem brings them out when building ends. */
  inTable: false,
};
