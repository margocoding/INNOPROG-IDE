import { render, screen } from '@testing-library/react';
import { LazyLessonMarkdown } from './LazyLessonMarkdown';

jest.mock('./LessonMarkdown', () => { throw new Error('Chunk download failed'); });

it('keeps the lesson readable as plain text if the renderer fails to load', async () => {
  const source = '**Условие** <button>test</button>';
  render(<LazyLessonMarkdown source={source} />);
  expect(await screen.findByText(source)).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
