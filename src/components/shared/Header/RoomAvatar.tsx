import React from "react";
import type { RoomMember } from "../../../hooks/useWebSocket";

export function profileName(member: RoomMember) {
  return [member.profile?.first_name, member.profile?.last_name].filter(Boolean).join(" ");
}

export function memberName(member: RoomMember) {
  return profileName(member) || member.username || member.mascot?.name ||
    (/^i\d+$/.test(member.telegramId) ? "Гость" : member.telegramId);
}

function trustedAvatar(roomId: string, value?: string | null) {
  const prefix = `/api/room/${encodeURIComponent(roomId)}/profile/avatar/`;
  if (value?.startsWith(prefix) && /^[a-f0-9-]{36}$/i.test(value.slice(prefix.length))) return value;
}

export default function RoomAvatar({ member, roomId }: { member: RoomMember; roomId: string }) {
  const [failedUrl, setFailedUrl] = React.useState<string>();
  const { profile } = member;
  const url = !profile && member.mascot
    ? "/room-animals/" + member.mascot.animal + ".svg"
    : trustedAvatar(roomId, profile?.avatar_url);
  if (url && url !== failedUrl) {
    return <img
      src={url}
      alt={profile ? `Фото профиля INNOPROG — ${memberName(member)}` : memberName(member)}
      referrerPolicy="no-referrer"
      className="w-full h-full rounded-full object-cover"
      onError={() => setFailedUrl(url)}
    />;
  }
  const initials = [profile?.first_name, profile?.last_name]
    .map(part => part?.[0]).join("").toUpperCase();
  return <>{initials || member.username?.slice(0, 2).toUpperCase() || member.telegramId.slice(0, 2)}</>;
}
