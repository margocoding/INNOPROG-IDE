import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from "@heroui/react";
import React, { useCallback, useEffect } from "react";

const MAX_NAME_LENGTH = 120;

interface IProps {
  onSendForm: (username?: string) => void;
  onOpen: () => void;
  onOpenChange: (val: boolean) => void;
  isOpen: boolean;
  currentUsername?: string;
  suggestedName?: string;
  rememberName?: boolean;
}

const StartFormModal: React.FC<IProps> = ({
  onSendForm,
  onOpenChange,
  isOpen,
  currentUsername,
  suggestedName,
  rememberName = true,
}) => {
  const [draft, setDraft] = React.useState<string>();
  const username = draft ?? (currentUsername || suggestedName?.slice(0, MAX_NAME_LENGTH) || "");

  useEffect(() => {
    setDraft(undefined);
  }, [currentUsername, isOpen]);

  const onSubmit = useCallback(() => {
    const currentName = username.trim();
    if (!currentName || currentName.length > MAX_NAME_LENGTH) return;

    if (rememberName) localStorage.setItem("innoprog-username", currentName);
    onSendForm(currentName);
    onOpenChange(false);
  }, [username, rememberName, onSendForm, onOpenChange]);

  return (
    <Modal onOpenChange={onOpenChange} isOpen={isOpen}>
      <ModalContent>
        <ModalHeader>Имя участника</ModalHeader>
        <ModalBody>
          <Input
            onKeyUp={(e) => {
              if (e.key === "Enter") {
                onSubmit();
              }
            }}
            maxLength={MAX_NAME_LENGTH}
            aria-label="Имя участника"
            placeholder="Введите имя"
            value={username}
            onChange={(e) => setDraft(e.target.value)}
          />
          {suggestedName && (
            <p className="text-sm">Участники уже видят ваш профиль INNOPROG. Здесь можно изменить только имя в комнате.</p>
          )}
        </ModalBody>
        <ModalFooter>
          <Button color="secondary" onPress={onSubmit}>
            Сохранить
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
};

export default StartFormModal;
