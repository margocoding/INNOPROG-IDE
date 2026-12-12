import React from "react";
import { Modal, ModalContent, ModalHeader } from "@heroui/react";
import type { RoomMember } from "../../../hooks/useWebSocket";
import RoomAvatar, { profileName } from "./RoomAvatar";

interface Props {
  member: RoomMember;
  roomId: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function MemberProfileModal({ member, roomId, isOpen, onOpenChange }: Props) {
  const name = profileName(member) || member.username || member.telegramId;
  const position = member.profile?.position?.trim();
  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} placement="center" size="sm"
      classNames={{
        base: "mx-4 rounded-2xl border border-ide-border bg-ide-secondary text-ide-text-primary",
        closeButton: "text-ide-text-secondary hover:text-ide-text-primary",
      }}>
      <ModalContent>
        <ModalHeader className="flex items-center gap-4 py-6 pl-5 pr-11">
          <span aria-hidden="true"
            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#9c78ff] text-xl font-semibold text-white">
            <RoomAvatar member={member} roomId={roomId} />
          </span>
          <span className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
            <span className="text-lg font-semibold leading-6">{name}</span>
            {position && <span className="text-sm font-normal leading-5 text-ide-text-secondary">{position}</span>}
          </span>
        </ModalHeader>
      </ModalContent>
    </Modal>
  );
}
