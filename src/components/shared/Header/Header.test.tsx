import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Header from "./Header";
import { toast } from "react-toastify";

const mockOpen = jest.fn();
jest.mock("@heroui/react", () => ({
  useDisclosure: () => ({
    isOpen: true, onOpen: mockOpen, onOpenChange: jest.fn(),
  }),
  Modal: ({ children }: any) => <div role="dialog">{children}</div>,
  ModalHeader: ({ children }: any) => <div>{children}</div>,
  ModalContent: ({ children }: any) => <div>{children}</div>,
  Popover: ({ children }: any) => <div>{children}</div>,
  PopoverTrigger: ({ children }: any) => <div>{children}</div>,
  PopoverContent: ({ children }: any) => <div>{children}</div>,
  Button: ({ children, onPress, ...props }: any) => (
    <button onClick={onPress} {...props}>{children}</button>
  ),
}));
jest.mock("../../../utils/platform", () => ({ isDesktop: () => true }));
jest.mock("react-toastify", () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));
jest.mock("../Room/Settings/Settings", () => ({
  __esModule: true, default: () => <div>settings</div>,
}));
jest.mock("../Room/StartFormModal/StartFormModal", () => ({
  __esModule: true,
  default: ({ onSendForm, currentUsername }: any) => (
    <button onClick={() => onSendForm(`${currentUsername || "New"} edited`)}>
      edit-profile
    </button>
  ),
}));

const members = [
  {
    telegramId: "self",
    username: "Self",
    online: true,
    isYourself: true,
    userColor: "#ff0000",
  },
  {
    telegramId: "other",
    username: "Other",
    online: false,
    isYourself: false,
    userColor: "#00ff00",
  },
] as any;

describe("Header", () => {
  it("switches the logo with the IDE theme", () => {
    const { rerender } = render(<Header />);
    const logo = screen.getByAltText("INNOPROG");
    expect(logo.getAttribute("src")).toBe("/logo.svg");
    rerender(<Header lightTheme />);
    expect(logo.getAttribute("src")).toBe("/logo-light.svg");
    rerender(<Header lightTheme={false} />);
    expect(logo.getAttribute("src")).toBe("/logo.svg");
  });

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });

  it("sorts members, opens editing and submits a changed name", () => {
    const onEditMember = jest.fn();
    render(
      <Header
        members={members}
        myTelegramId="self"
        roomId="room-1"
        isTeacher
        roomPermissions={{
          studentCursorEnabled: true,
          studentSelectionEnabled: true,
          studentEditCodeEnabled: true,
        }}
        onPermissionsChange={jest.fn()}
        onCompleteSession={jest.fn()}
        onEditMember={onEditMember}
      />,
    );
    expect(screen.getByText("settings")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Изменить моё имя в комнате"));
    expect(mockOpen).toHaveBeenCalled();
    fireEvent.click(screen.getByText("edit-profile"));
    expect(onEditMember).toHaveBeenCalledWith("Self edited", "self");
    expect(screen.getByText(/Всего: 2/)).toBeInTheDocument();
  });

  it("copies a clean student room link", async () => {
    render(
      <Header
        members={members}
        myTelegramId="self"
        roomId="room-1"
        isTeacher
        roomPermissions={{
          studentCursorEnabled: true,
          studentSelectionEnabled: true,
          studentEditCodeEnabled: true,
        }}
        onPermissionsChange={jest.fn()}
        onCompleteSession={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Поделиться"));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining("roomId=room-1"),
    ));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Ссылка скопирована")
    );
  });

  it("renders a simple header without room collaboration controls", () => {
    render(<Header members={[]} />);
    expect(screen.getByAltText("INNOPROG")).toBeInTheDocument();
    expect(screen.queryByText("settings")).toBeNull();
  });
});

it("shows one full name in place of each verified alias and preserves guest names", () => {
  const avatar = "/api/room/abc/profile/avatar/11223344-5555-4444-8888-001122334455";
  const profile = { first_name: "Анна", last_name: "Мирова", avatar_url: avatar };
  render(<Header roomId="abc" myTelegramId="self" members={[
    { ...members[0], username: "Я", profile: { ...profile, avatar_url: "https://example.org/a" } },
    { ...members[1], username: "Псевдоним", online: true, profile },
    { ...members[1], telegramId: "third", username: "Псевдоним", online: true },
  ]} />);
  expect(screen.getAllByText("Анна Мирова")).toHaveLength(2);
  expect(screen.queryByText(/^(Имя|Фамилия):/)).toBeNull();
  expect(screen.getAllByText("Псевдоним")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Изменить моё имя в комнате" })).toBeNull();
  const images = screen.getAllByAltText(/Фото профиля/);
  expect(images).toHaveLength(2);
  images.forEach(image => {
    expect(image).toHaveAttribute("src", avatar);
    fireEvent.error(image);
  });
  expect(screen.getAllByText("АМ")).toHaveLength(4);
});

it.each([true, false])("shows the live verified profile from the header and the list (owner = %s)", isTeacher => {
  const onEditMember = jest.fn();
  const me = { ...members[0], profile: { first_name: "Анна", last_name: "Мирова", position: "Разработчик" } };
  const peer = { ...members[1], online: true, profile: { first_name: "Алексей", last_name: "Смирнов" } };
  const header = (person: typeof me) => <Header roomId="abc" myTelegramId="self"
    members={[person, peer]} isTeacher={isTeacher} onEditMember={onEditMember} />;
  const { rerender } = render(header(me));
  fireEvent.click(screen.getByTitle("Открыть профиль — Анна Мирова"));
  const card = within(screen.getByRole("dialog"));
  expect(card.getByText("Анна Мирова")).toBeInTheDocument();
  expect(card.getByText("Разработчик")).toBeInTheDocument();
  expect(screen.queryByText("edit-profile")).toBeNull();
  rerender(header({ ...me, profile: undefined }));
  expect(screen.queryByText("Анна Мирова")).toBeNull();
  expect(screen.queryByText("Разработчик")).toBeNull();
  fireEvent.click(screen.getByText("Алексей Смирнов"));
  expect(within(screen.getByRole("dialog")).getByText("Алексей Смирнов")).toBeInTheDocument();
  expect(screen.queryByText("edit-profile")).toBeNull();
  expect(onEditMember).not.toHaveBeenCalled();
});

it("allows only the room owner to edit a guest alias other than their own", () => {
  const onEditMember = jest.fn();
  const { rerender } = render(<Header roomId="abc" myTelegramId="self" members={members} />);
  fireEvent.click(screen.getByText("Other"));
  expect(within(screen.getByRole("dialog")).getByText("Other")).toBeInTheDocument();
  expect(screen.queryByText("edit-profile")).toBeNull();
  rerender(<Header roomId="abc" myTelegramId="self" members={members} isTeacher onEditMember={onEditMember} />);
  fireEvent.click(screen.getByRole("button", { name: "Изменить имя — Other" }));
  fireEvent.click(screen.getByText("edit-profile"));
  expect(onEditMember).toHaveBeenCalledWith("Other edited", "other");
});

it("keeps the guest portrait when a pupil chooses a name and prefers verified profiles", () => {
  const guest = { ...members[0], telegramId: "i123456789", username: undefined,
    mascot: { name: "Фиолетовый лис", animal: "fox", color: "#9c78ff" } };
  const header = (member: typeof guest) => <Header roomId="lesson" members={[member]} />;
  const { rerender } = render(header(guest));
  expect(screen.getByTitle("Фиолетовый лис").querySelector("img")).toHaveAttribute("src", "/room-animals/fox.svg");
  expect(screen.queryByText(/i123456789/)).toBeNull();
  rerender(header({ ...guest, username: "Алиса" }));
  expect(screen.getByTitle("Алиса").querySelector("img")).toHaveAttribute("src", "/room-animals/fox.svg");
  rerender(header({ ...guest, mascot: undefined, profile: { first_name: "Анна", last_name: "Мирова" } }));
  expect(screen.getByText("Анна Мирова")).toBeVisible();
  expect(screen.queryByAltText("Фиолетовый лис")).toBeNull();
});
