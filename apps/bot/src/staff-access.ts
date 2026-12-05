/**
 * Who may run staff-only event commands from Discord (create, cancel, assign).
 *
 * The API trusts the bot's shared token and does not know a caller's roles, so
 * the bot must check. The live test on 2026-12-05 found that any member could
 * create, cancel or re-seat any event, since every post shows its event ID.
 *
 * Rule: Manage Server (which Administrator and the owner also have) always
 * counts. Otherwise the member needs one of the server's configured staff or
 * admin roles. With no roles configured, only Manage Server counts: a new
 * server is closed by default, not open to everyone.
 */
export type StaffRoleSettings = {
  staffRoleIds?: string[] | null;
  adminRoleIds?: string[] | null;
};

export function isEventStaff(input: {
  memberRoleIds: string[];
  canManageServer: boolean;
  settings: StaffRoleSettings | null;
}): boolean {
  if (input.canManageServer) return true;
  const allowed = [
    ...(input.settings?.staffRoleIds ?? []),
    ...(input.settings?.adminRoleIds ?? []),
  ];
  return (
    allowed.length > 0 && input.memberRoleIds.some((id) => allowed.includes(id))
  );
}

export const STAFF_ONLY_MESSAGE =
  "Only event staff can do that. Ask a server admin to give you a staff role in Artemis settings.";
