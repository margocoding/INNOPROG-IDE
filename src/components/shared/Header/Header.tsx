import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  useDisclosure,
} from "@heroui/react";
import React from "react";
import { toast } from "react-toastify";
import { isDesktop } from "../../../utils/platform";
import { RoomPermissions } from "../../../types/room";
import Settings, { type SharedConsoleSetting } from "../Room/Settings/Settings";
import { RoomMember } from "../../../hooks/useWebSocket";
import StartFormModal from "../Room/StartFormModal/StartFormModal";
import RoomAvatar from "./RoomAvatar";
import "./Header.css";

interface IProps {
  lightTheme?: boolean;
  mobileNavigation?: React.ReactNode;
  roomLessonControl?: React.ReactNode;
  sharedConsole?: SharedConsoleSetting;
  onShowRoomPlace?: () => void;
  members?: RoomMember[];
  onEditMember?: (username?: string, telegramId?: string) => void;
  onCompleteSession?: () => void;
  myTelegramId?: string;
  roomPermissions?: RoomPermissions;
  isTeacher?: boolean;
  onPermissionsChange?: (permissions: RoomPermissions) => void;
  roomId?: string | null;
  completedSession?: boolean;
}

const Header: React.FC<IProps> = ({
  lightTheme = false,
  mobileNavigation,
  roomLessonControl,
  sharedConsole,
  onShowRoomPlace,
  members,
  onEditMember,
  myTelegramId,
  roomPermissions,
  isTeacher = false,
  onPermissionsChange,
  roomId,
  onCompleteSession,
  completedSession,
}) => {
  const logo = lightTheme ? "/logo-light.png" : "/logo.svg";
  const { isOpen, onOpen, onOpenChange } = useDisclosure();
  const [editingMember, setEditingMember] = React.useState<RoomMember | null>(
    null
  );
  const [showMembersCard, setShowMembersCard] = React.useState<boolean>(false);

  const suggestedName = (member: RoomMember) =>
    [member.profile?.first_name, member.profile?.last_name].filter(Boolean).join(" ");
  const displayName = (member: RoomMember) =>
    member.username || suggestedName(member) || member.telegramId;

  const handleMemberClick = (member: RoomMember) => {
    // Разрешаем редактировать только свой профиль
    if (member.telegramId === myTelegramId || isTeacher) {
      setEditingMember(member);
      onOpen();
    }
  };

  const handleEditSubmit = (username?: string) => {
    if (onEditMember) {
      onEditMember(username, editingMember?.telegramId);
    }
    setEditingMember(null);
  };

  // Функции для работы с участниками
  const sortedMembers = React.useMemo(() => {
    if (!members) return [];
    return [...members].sort((a, b) => {
      // Сначала онлайн, потом оффлайн
      if (a.online !== b.online) {
        return a.online ? -1 : 1;
      }
      // Внутри каждой группы сортируем по имени
      const nameA = a.username || a.telegramId;
      const nameB = b.username || b.telegramId;
      return nameA.localeCompare(nameB);
    });
  }, [members]);

  const onlineMembers = sortedMembers.filter((member) => member.online);
  const self = onlineMembers.find(member => member.isYourself && member.profile);
  const visibleMembers = self
    ? [self, ...onlineMembers.filter(member => member !== self)].slice(0, 3)
    : onlineMembers.slice(0, 3);
  const telegramInitData = roomId
    ? undefined
    : window.Telegram?.WebApp?.initDataUnsafe;
  const studentRoomLink = React.useMemo(() => {
    if (!roomId) {
      return "";
    }

    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set("roomId", roomId);
    return url.toString();
  }, [roomId]);

  const copyStudentRoomLink = React.useCallback(async () => {
    if (!studentRoomLink) {
      toast.error("Не удалось создать ссылку");
      return;
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(studentRoomLink);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = studentRoomLink;
        textarea.setAttribute("readonly", "true");
        textarea.style.position = "fixed";
        textarea.style.left = "-9999px";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }

      toast.success("Ссылка скопирована");
    } catch (error) {
      console.error("Failed to copy room link:", error);
      toast.error("Не удалось скопировать ссылку");
    }
  }, [studentRoomLink]);

    if (!isDesktop() && telegramInitData && Object.keys(telegramInitData).length) {
        try {
            window.Telegram?.WebApp?.expand?.();
            window.Telegram?.WebApp?.requestFullscreen?.();
            window.Telegram?.WebApp?.disableVerticalSwipes?.();
        } catch (e) {
            console.error(e);
        }

        return <header className="ide-header mt-[75px] bg-ide-secondary border-b border-ide-border flex items-center justify-between px-2 gap-2">
          {mobileNavigation && <><img src={logo} alt="INNOPROG" className="h-8 my-3"/>{mobileNavigation}</>}
        </header>
    }

  const compactOwnerHeader = Boolean(roomId && isTeacher);
  const mobileVisibleMembers = isDesktop() ? visibleMembers : visibleMembers.slice(0, 2);
  // Показываем кнопку "ещё" всегда, если есть участники (для просмотра полной информации)
  const mobileHasMoreMembers = sortedMembers.length > 0;

  return (
    <>
      <header className={`ide-header bg-ide-secondary border-b border-ide-border flex items-center justify-between relative px-2 md:px-6 gap-2 md:gap-4 ${mobileNavigation ? "console-header" : ""} ${roomLessonControl ? "lesson-header" : ""} ${roomId ? "flex-wrap md:flex-nowrap" : ""} ${compactOwnerHeader ? "room-owner-header" : ""}`}>
        <div className={mobileNavigation ? "console-header-brand" : "contents"}>
          <div className="room-header-brand-actions flex shrink-0 items-center gap-2 md:gap-3">
            <div className="shrink-0 py-3 md:py-4">
              <img src={logo} alt="INNOPROG" className="h-8 md:h-10" />
            </div>

          </div>
          {!compactOwnerHeader && mobileNavigation}
        </div>

        {(roomLessonControl || (roomId && roomPermissions)) && (
          <div className={`room-header-controls ${roomLessonControl ? "room-header-controls--with-tasks" : ""}`}>
            {roomLessonControl}
            {roomId && roomPermissions && (
            <Settings
              sharedConsole={sharedConsole}
              isTeacher={isTeacher}
              onCompleteSession={onCompleteSession!}
              onPermissionsChange={onPermissionsChange!}
              roomPermissions={roomPermissions}
              completedSession={Boolean(completedSession)}
            />
            )}
          </div>
        )}

        {compactOwnerHeader && mobileNavigation && <div className="room-owner-navigation">{mobileNavigation}</div>}

        {roomId && members && members.length > 0 && (
          <div className="room-header-members flex gap-1 md:gap-4 items-center relative flex-shrink-0 min-w-0">
            {mobileVisibleMembers.map((member) => (
              <button
                type="button"
                disabled={!isTeacher && member.telegramId !== myTelegramId}
                aria-label={member.telegramId === myTelegramId
                  ? "Изменить моё имя в комнате"
                  : displayName(member)}
                key={member.telegramId}
                className={`room-header-avatar border-2 p-[2px] md:p-[3px] rounded-full cursor-pointer transition-all duration-200 hover:scale-105 flex-shrink-0 ${
                  member?.userColor && `border-[${member?.userColor}]`
                }`}
                style={{
                  borderColor: member?.userColor,
                }}
                onClick={() => handleMemberClick(member)}
                title={
                  member.telegramId === myTelegramId
                    ? "Нажмите чтобы изменить имя"
                    : `Участник: ${displayName(member)} ${
                        member.online ? "(онлайн)" : "(оффлайн)"
                      }`
                }
              >
                <span
                  className={`bg-[#444] h-8 w-8 md:h-12 md:w-12 flex items-center justify-center rounded-full text-white text-xs md:text-sm font-medium transition-opacity duration-200 ${
                    !member.online && "opacity-50"
                  }`}
                >
                  <RoomAvatar member={member} roomId={roomId} />
                </span>
              </button>
            ))}

            {(mobileHasMoreMembers || onShowRoomPlace) && (
              <Popover
                isOpen={showMembersCard}
                onOpenChange={setShowMembersCard}
              >
                <PopoverTrigger>
                  <button
                    aria-label="Участники комнаты"
                    className="border-2 border-dashed border-gray-500 p-[2px] md:p-[3px] rounded-full cursor-pointer transition-all duration-200 hover:scale-105 hover:border-gray-400 flex-shrink-0"
                    title={
                      sortedMembers.length > (isDesktop() ? 3 : 2)
                        ? `Ещё ${sortedMembers.length - (isDesktop() ? 3 : 2)} участников`
                        : `Все участники (${sortedMembers.length})`
                    }
                  >
                    <span className="bg-gray-600 h-8 w-8 md:h-12 md:w-12 flex items-center justify-center rounded-full text-white text-xs md:text-sm font-medium hover:bg-gray-500 transition-colors duration-200">
                      <img
                        src="/icons/members.svg"
                        alt="members list"
                        className="w-4 h-4 md:w-5 md:h-5"
                      />
                    </span>
                  </button>
                </PopoverTrigger>

                <PopoverContent className={"p-3 bg-ide-background"}>
                  <div className="mb-3 w-full flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-ide-text-primary mb-1">
                        Участники комнаты
                      </h3>
                      <p className="text-xs text-ide-text-secondary">
                        Всего: {sortedMembers.length}, Онлайн:{" "}
                        {onlineMembers.length}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {onShowRoomPlace && (
                        <Button
                          isIconOnly
                          size="sm"
                          aria-label="Показать место всем"
                          title="Показать место всем"
                          className="h-8 w-8 min-w-0 rounded-xl border border-ide-border bg-ide-secondary text-ide-text-primary hover:bg-ide-editor"
                          onPress={() => {
                            setShowMembersCard(false);
                            onShowRoomPlace();
                          }}
                        >
                          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                            <circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" />
                            <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
                          </svg>
                        </Button>
                      )}
                      <Button
                        size="sm"
                        onPress={copyStudentRoomLink}
                        className="shrink-0 min-w-0 h-8 px-3 gap-2 bg-ide-secondary hover:bg-ide-editor border border-ide-border text-ide-text-primary text-xs font-medium rounded-xl transition-colors duration-200 disabled:opacity-60"
                        disabled={!roomId}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <circle cx="18" cy="5" r="3" />
                          <circle cx="6" cy="12" r="3" />
                          <circle cx="18" cy="19" r="3" />
                          <path d="M8.59 13.51 15.42 17.49" />
                          <path d="M15.41 6.51 8.59 10.49" />
                        </svg>
                        <span>Поделиться</span>
                      </Button>
                    </div>
                  </div>

                  <div className="max-h-[min(20rem,50vh)] overflow-y-auto space-y-2 w-full">
                    {sortedMembers.map((member) => (
                      <div
                        key={member.telegramId}
                        className={`flex items-center gap-3 p-2 rounded-lg transition-all duration-300 cursor-pointer hover:bg-ide-editor bg-ide-secondary border border-ide-border ${
                          !member.online && "opacity-60"
                        }`}
                        onClick={() => {
                          handleMemberClick(member);
                          setShowMembersCard(false);
                        }}
                      >
                        <div
                          className="border-2 p-[2px] rounded-full"
                          style={{
                            borderColor: member?.userColor || "#666",
                          }}
                        >
                          <span
                            className={`bg-[#444] h-8 w-8 flex items-center justify-center rounded-full text-white text-xs font-medium ${
                              !member.online && "opacity-70"
                            }`}
                          >
                            <RoomAvatar member={member} roomId={roomId} />
                          </span>
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-sm font-medium truncate ${
                                member.online
                                  ? "text-ide-text-primary"
                                  : "text-ide-text-secondary"
                              }`}
                            >
                              {member.username || suggestedName(member) ||
                                `User ${member.telegramId.slice(-4)}`}
                            </span>

                            {member.telegramId === myTelegramId && (
                              <span className="text-xs bg-ide-button-primary/30 text-ide-button-primary px-2 py-0.5 rounded border border-ide-button-primary/50">
                                Вы
                              </span>
                            )}
                          </div>

                          {member.profile && (
                            <div className="text-xs text-ide-text-secondary break-words">
                              {member.profile.first_name && <div>Имя: {member.profile.first_name}</div>}
                              {member.profile.last_name && <div>Фамилия: {member.profile.last_name}</div>}
                            </div>
                          )}
                          <div className="flex items-center gap-2 mt-0.5">
                            <div
                              className={`w-2 h-2 rounded-full ${
                                member.online
                                  ? "bg-ide-button-primary"
                                  : "bg-gray-500"
                              }`}
                            />
                            <span className="text-xs text-ide-text-secondary">
                              {member.online ? "Онлайн" : "Оффлайн"}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 pt-3 border-t border-ide-border flex justify-between gap-3 items-center">
                    <span className="text-xs text-ide-text-secondary">
                      Нажмите на участника для редактирования
                    </span>
                    <button
                      onClick={() => setShowMembersCard(false)}
                      className="text-xs text-ide-button-primary hover:text-ide-button-primary-hover transition-colors duration-200 hover:underline"
                    >
                      Закрыть
                    </button>
                  </div>
                </PopoverContent>
              </Popover>
            )}
          </div>
        )}
      </header>

      <StartFormModal
        isOpen={isOpen}
        onOpen={onOpen}
        onOpenChange={onOpenChange}
        onSendForm={handleEditSubmit}
        currentUsername={editingMember?.username || ""}
        suggestedName={editingMember?.isYourself && self ? suggestedName(self) : undefined}
        rememberName={editingMember?.telegramId === myTelegramId}
      />
    </>
  );
};

export default Header;
