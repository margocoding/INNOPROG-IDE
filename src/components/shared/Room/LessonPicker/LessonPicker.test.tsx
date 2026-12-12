import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Language } from '../../../../types/task';
import LessonPicker from './LessonPicker';

jest.mock('../../../../utils/roomSession', () => ({ currentRoomToken: () => 'test' }));
jest.mock('./LessonCodeField', () => ({ LessonCodeField: () => null }));
jest.mock('@heroui/react', () => {
  const Container = ({ children }: any) => <div>{children}</div>;
  return {
    Modal: ({ children, onOpenChange }: any) => <div>
      <button onClick={() => onOpenChange(false)}>Закрыть</button>{children}
    </div>,
    ModalBody: Container, ModalContent: Container, ModalHeader: Container, ModalFooter: Container,
    Button: Container,
    Tabs: ({ onSelectionChange }: any) => <div>
      <button onClick={() => onSelectionChange('platform')}>Платформа</button>
      <button onClick={() => onSelectionChange('personal')}>Личные</button>
    </div>,
    Autocomplete: ({ items, onSelectionChange }: any) => <div>
      {items.map((item: any) => <button key={item.id} onClick={() => onSelectionChange(item.id)}>
        {item.label}
      </button>)}
    </div>,
  };
});

afterEach(() => jest.restoreAllMocks());

function mockLessons() {
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const path = String(url);
    const page = Number(new URL(path, 'https://test.local').searchParams.get('page'));
    const data = path.endsWith('modules') ? [{ id: 2, name: 'Python' }]
      : path.endsWith('personal') ? []
      : { items: [{ id: page, title: 'Урок ' + page, language: 'py' }], hasMore: page === 1 };
    return new Response(JSON.stringify(data));
  });
  return (path: string) => fetch.mock.calls.filter(([url]) => String(url).includes('/lessons/' + path)).length;
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('loads personal library on demand and keeps completed pages for one dialog only', async () => {
  const requests = mockLessons();
  render(<LessonPicker room="abc" select={jest.fn()} />);
  click('Задачи');
  fireEvent.click(await screen.findByText('Python'));
  await screen.findByText('Урок 2');
  expect(requests('personal')).toBe(0);
  click('Личные');
  await screen.findByText('Личных задач пока нет');
  expect(requests('personal')).toBe(1);
  click('Платформа');
  await screen.findByText('Урок 2');
  expect(requests('platform')).toBe(2);
  click('Закрыть');
  click('Задачи');
  await screen.findByText('Урок 2');
  expect(requests('platform')).toBe(4);
  expect(requests('modules')).toBe(2);
});

test('fetches personal actions immediately for an active personal task', async () => {
  const requests = mockLessons();
  render(<LessonPicker room="abc" active={{ key: 'personal:1', task: null, revision: 1, language: Language.PY }} select={jest.fn()} />);
  click('Задачи');
  await screen.findByText('Python');
  expect(requests('personal')).toBe(1);
});

test('does not reuse partial pages after a failed request', async () => {
  const requests = mockLessons();
  jest.mocked(globalThis.fetch)
    .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 2, name: 'Python' }])))
    .mockResolvedValueOnce(new Response(JSON.stringify({ items: [], hasMore: true })))
    .mockRejectedValueOnce(new Error('Offline'));
  render(<LessonPicker room="abc" select={jest.fn()} />);
  click('Задачи');
  fireEvent.click(await screen.findByText('Python'));
  await screen.findByText('Offline');
  click('Личные');
  await screen.findByText('Личных задач пока нет');
  click('Платформа');
  await screen.findByText('Урок 2');
  expect(requests('platform')).toBe(4);
});
