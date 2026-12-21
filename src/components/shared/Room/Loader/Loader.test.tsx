import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "fs";
import Loader from "./Loader";

describe("Loader", () => {
  it("offers an explicit tab transfer instead of a connection failure", () => {
    const resume = jest.fn();
    render(<Loader onResume={resume} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(resume).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Продолжить здесь" }));
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("shows connection progress and errors", () => {
    const { rerender } = render(<Loader />);
    const status = screen.getByRole("status", { name: "Подключение к комнате…" });
    expect(status.textContent).toBe("");
    const initial = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
    expect(status.innerHTML.replace(/>\s+</g, "><").trim()).toEqual(
      initial.querySelector(".ide-skeleton")?.innerHTML.replace(/>\s+</g, "><").trim()
    );
    rerender(<Loader message="Соединение потеряно" />);
    expect(screen.getByText("Ошибка подключения")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Соединение потеряно");
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<Loader message="Custom" isError />);
    expect(screen.getByText("Custom")).toBeInTheDocument();
  });
});
