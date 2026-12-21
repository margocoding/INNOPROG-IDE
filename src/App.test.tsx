import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import App from './App';

const mockUseWebSocket = jest.fn((_params?: unknown) => ({ telegramId: null }));

jest.mock('./components/shared/Room/Cursor/Cursor', () => () => <div data-testid="cursor" />);
jest.mock('./components/shared/Code/IDE/IDE', () => () => <div data-testid="ide" />);
jest.mock('./hooks/useWebSocket', () => ({
  useWebSocket: (params: unknown) => mockUseWebSocket(params),
}));

beforeEach(() => {
  sessionStorage.clear();
  mockUseWebSocket.mockImplementation((_params?: unknown) => ({ telegramId: null }));
});

afterEach(() => {
  delete (window as any).Telegram;
  mockUseWebSocket.mockClear();
});
test('renders the IDE shell and passes URL room parameters to the app', () => {
  window.history.pushState({}, '', '/?roomId=room-1&roomToken=token-1&telegramId=123');
  render(<App />);
  expect(screen.getByTestId('cursor')).toBeInTheDocument();
  expect(screen.getByTestId('ide')).toBeInTheDocument();
  expect(window.location.search).toBe('?roomId=room-1');
  expect(mockUseWebSocket).toHaveBeenCalledWith(expect.objectContaining({
    myTelegramId: '123', roomToken: 'token-1',
  }));
});

test('passes a fragment launch code without keeping it in the address bar', () => {
  window.history.pushState({}, '', '/?roomId=room-1#launchCode=single-use-code');
  render(<App />);
  expect(window.location.hash).toBe('');
  expect(mockUseWebSocket).toHaveBeenCalledWith(expect.objectContaining({
    roomLaunchCode: 'single-use-code',
  }));
});

test('offers the authenticated Telegram first name to a room', () => {
  (window as any).Telegram = {
    WebApp: { initDataUnsafe: { user: { id: 123, first_name: 'Александр' } } },
  };
  window.history.pushState({}, '', '/?roomId=room-1');

  render(<App />);

  expect(mockUseWebSocket).toHaveBeenCalledWith(expect.objectContaining({
    suggestedUsername: 'Александр',
  }));
});

test('only an active room gets a board and switching keeps both editors mounted', () => {
  window.history.pushState({}, '', '/?roomId=lesson');
  const connection = { telegramId: null, boardRoom: 'lesson', completed: false };
  mockUseWebSocket.mockReturnValue(connection);
  const { rerender } = render(<App />);
  const editor = screen.getByTestId('ide');
  const board = screen.getByTitle('Доска комнаты');
  const button = screen.getByRole('button', { name: 'Открыть доску' });
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(editor.parentElement).toHaveAttribute('inert');
  fireEvent.click(screen.getByRole('button', { name: 'Вернуться к коду' }));
  expect(screen.getByTestId('ide')).toBe(editor);
  expect(screen.getByTitle('Доска комнаты')).toBe(board);
  expect(editor.parentElement).not.toHaveAttribute('inert');
  connection.completed = true;
  rerender(<App key="completed" />);
  expect(screen.queryByTitle('Доска комнаты')).toBeNull();
});

test('standalone board starts on demand and is absent on task pages', () => {
  window.history.pushState({}, '', '/?lang=py');
  const view = render(<App />);
  expect(screen.queryByTitle('Доска вкладки')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Открыть доску' }));
  expect(screen.getByTitle('Доска вкладки')).toBeInTheDocument();
  view.unmount();
  window.history.pushState({}, '', '/?task_id=42');
  render(<App />);
  expect(screen.queryByRole('button', { name: 'Открыть доску' })).toBeNull();
});

test('another tab writing a guest ID does not change the active room connection', () => {
  const key = 'innoprog-room-client-id:guest-tabs';
  window.history.pushState({}, '', '/?roomId=guest-tabs');
  localStorage.setItem(key, 'i123');
  try {
    const view = render(<App data-render="one" />);
    const initial = mockUseWebSocket.mock.calls.at(-1)?.[0];
    const count = mockUseWebSocket.mock.calls.length;
    expect(initial).toMatchObject({ roomId: 'guest-tabs', myTelegramId: null });
    localStorage.setItem(key, 'i456');
    view.rerender(<App data-render="two" />);
    expect(mockUseWebSocket.mock.calls.length).toBeGreaterThan(count);
    expect(mockUseWebSocket.mock.calls.at(-1)?.[0]).toBe(initial);
  } finally {
    localStorage.removeItem(key);
  }
});
