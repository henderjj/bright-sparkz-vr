/** What the jump round the table (JumpSystem) tells the other systems that read the same stick. */
export const jumping = {
  /** The turning stick is pushed forward to pick a spot, so it neither turns the player nor changes a piece. */
  aiming: false,
  /** The player was moved this frame: hands pulling them along let go. */
  landed: false,
};
