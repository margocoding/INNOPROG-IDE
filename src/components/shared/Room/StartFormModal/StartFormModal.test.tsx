import { fireEvent, render, screen } from "@testing-library/react";
import StartFormModal from "./StartFormModal";

jest.mock("@heroui/react", () => ({
  Modal: ({ children }: any) => <div>{children}</div>,
  ModalContent: ({ children }: any) => <div>{children}</div>,
  ModalHeader: ({ children }: any) => <div>{children}</div>,
  ModalBody: ({ children }: any) => <div>{children}</div>,
  ModalFooter: ({ children }: any) => <div>{children}</div>,
  Input: (props: any) => <input {...props} />,
  Button: ({ children, onPress }: any) => <button onClick={onPress}>{children}</button>,
}));

describe("StartFormModal", () => {
  it("prefills, edits and saves a trimmed username", () => {
    const send = jest.fn();
    const change = jest.fn();
    render(
      <StartFormModal
        isOpen
        onOpen={jest.fn()}
        onOpenChange={change}
        onSendForm={send}
        currentUsername="Old"
      />,
    );
    const input = screen.getByPlaceholderText("Введите имя");
    expect(input).toHaveValue("Old");
    fireEvent.change(input, { target: { value: " Alice " } });
    fireEvent.keyUp(input, { key: "Enter" });
    expect(send).toHaveBeenCalledWith("Alice");
    expect(localStorage.getItem("innoprog-username")).toBe("Alice");
    expect(change).toHaveBeenCalledWith(false);
  });

  it("does not submit an empty username", () => {
    const send = jest.fn();
    render(
      <StartFormModal
        isOpen
        onOpen={jest.fn()}
        onOpenChange={jest.fn()}
        onSendForm={send}
      />,
    );
    fireEvent.click(screen.getByText("Сохранить"));
    expect(send).not.toHaveBeenCalled();
  });
});

it("suggests the profile only in an empty field and leaves manual edits intact", () => {
  const props = { isOpen: true, onOpen: jest.fn(), onOpenChange: jest.fn(), onSendForm: jest.fn() };
  const { rerender } = render(<StartFormModal {...props} />);
  const field = screen.getByLabelText("Имя участника");
  rerender(<StartFormModal {...props} suggestedName="Анна Мирова" />);
  expect(field).toHaveValue("Анна Мирова");
  expect(props.onSendForm).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "Псевдоним" } });
  rerender(<StartFormModal {...props} suggestedName="Анна М." />);
  expect(field).toHaveValue("Псевдоним");
});

it("never saves a profile suggestion exceeding the room name limit", () => {
  const send = jest.fn();
  const previous = localStorage.getItem("innoprog-username");
  render(<StartFormModal isOpen onOpen={jest.fn()} onOpenChange={jest.fn()}
    suggestedName={"а".repeat(241)} onSendForm={send} />);
  const field = screen.getByLabelText("Имя участника");
  expect(field).toHaveValue("а".repeat(120));
  fireEvent.change(field, { target: { value: "я".repeat(121) } });
  fireEvent.click(screen.getByText("Сохранить"));
  expect(send).not.toHaveBeenCalled();
  expect(localStorage.getItem("innoprog-username")).toBe(previous);
});
