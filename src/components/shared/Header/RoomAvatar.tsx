import React from "react";
import type { RoomMember } from "../../../hooks/useWebSocket";

function trustedAvatar(roomId: string, value?: string | null) {
  const prefix = `/api/room/${encodeURIComponent(roomId)}/profile/avatar/`;
  if (value?.startsWith(prefix) && /^[a-f0-9-]{36}$/i.test(value.slice(prefix.length))) return value;
}

export default function RoomAvatar({ member, roomId }: { member: RoomMember; roomId: string }) {
  const [failedUrl, setFailedUrl] = React.useState<string>();
  const { profile } = member;
  const url = trustedAvatar(roomId, profile?.avatar_url);
  if (url && url !== failedUrl) {
    return <img
      src={url}
      alt={`Фото профиля INNOPROG — ${member.username || profile?.first_name || member.telegramId}`}
      referrerPolicy="no-referrer"
      className="w-full h-full rounded-full object-cover"
      onError={() => setFailedUrl(url)}
    />;
  }
  const initials = [profile?.first_name, profile?.last_name]
    .map(part => part?.[0]).join("").toUpperCase();
  return <>{member.username?.slice(0, 2).toUpperCase() || initials || member.telegramId.slice(0, 2)}</>;
}
