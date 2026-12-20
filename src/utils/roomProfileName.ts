import type { RoomMember } from "../hooks/useWebSocket";

export function profileName(member: RoomMember) {
  return [member.profile?.first_name, member.profile?.last_name].filter(Boolean).join(" ");
}
