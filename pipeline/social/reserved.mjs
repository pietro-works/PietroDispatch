/**
 * M04 and M05 are reserved until their specifications are supplied. They have no behavior here:
 * disabled reports "not supplied", enabled is a hard stop, so nothing can stand in for them.
 */
export function reservedStatus(reserved, id) {
  if (reserved[id]?.enabled) throw new Error(`${id} is reserved and has no implementation: supply its specification first`);
  return 'skipped: reserved, specification not supplied';
}
