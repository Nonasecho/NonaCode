import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMessageContent } from './ChatMessageContent';

const mermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: mermaidMocks,
}));

describe('ChatMessageContent', () => {
  beforeEach(() => {
    delete document.documentElement.dataset.appTheme;
    mermaidMocks.initialize.mockClear();
    mermaidMocks.render.mockReset();
    mermaidMocks.render.mockResolvedValue({ svg: '<svg data-diagram="ready"><rect width="40" height="20" /></svg>' });
  });

  it('renders GFM tables, task lists, fenced code and KaTeX math', () => {
    const { container } = render(
      <ChatMessageContent content={`## Contract

| Layer | Owner |
| --- | --- |
| UI | React |

- [x] typed

\`\`\`typescript
const page = 1;
\`\`\`

Inline $a^2$ and block:

$$b^2 = c^2$$`} />,
    );

    expect(screen.getByRole('heading', { name: 'Contract' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByText('const page = 1;')).toBeInTheDocument();
    expect(container.querySelectorAll('.katex').length).toBeGreaterThanOrEqual(2);
  });

  it('renders safe links and images while making unsafe URLs inert', () => {
    render(
      <ChatMessageContent content={`[docs](https://example.com/docs)

![Screenshot](/mock/history-search.png)

[blocked](javascript:alert('no'))

![Blocked image](data:image/svg+xml;base64,PHN2Zy8+)`} />,
    );

    expect(screen.getByRole('link', { name: /docs/ })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: /docs/ })).toHaveAttribute('rel', 'noopener noreferrer');
    const screenshot = screen.getByRole('img', { name: 'Screenshot' });
    expect(screenshot).toHaveAttribute('src', '/mock/history-search.png');
    expect(screen.getByText('blocked').closest('a')).toBeNull();
    expect(screen.getByRole('img', { name: 'Blocked image' })).not.toHaveAttribute('src');

    fireEvent.error(screenshot);
    expect(screen.getByRole('img', { name: 'Screenshot' }).tagName).toBe('SPAN');
  });

  it('does not execute or mount raw HTML', () => {
    const { container } = render(
      <ChatMessageContent content={'before <script>window.compromised = true</script> after <button>raw action</button>'} />,
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('button')).toBeNull();
    expect((window as Window & { compromised?: boolean }).compromised).toBeUndefined();
  });

  it('renders Mermaid fences through the strict diagram component', async () => {
    render(<ChatMessageContent content={'```mermaid\nflowchart LR\nA --> B\n```'} />);

    const diagram = await screen.findByLabelText('Mermaid 图表');
    expect(diagram.querySelector('svg[data-diagram="ready"]')).toBeInTheDocument();
    expect(mermaidMocks.render).toHaveBeenCalledWith(expect.stringMatching(/^mermaid-/), 'flowchart LR\nA --> B');
    expect(mermaidMocks.initialize).toHaveBeenCalledWith(expect.objectContaining({
      startOnLoad: false,
      securityLevel: 'strict',
    }));

    document.documentElement.dataset.appTheme = 'dark';
    await waitFor(() => {
      expect(mermaidMocks.initialize).toHaveBeenCalledWith(expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'dark',
      }));
    });
    expect(mermaidMocks.render.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('shows an accessible Mermaid fallback when parsing fails', async () => {
    mermaidMocks.render.mockRejectedValueOnce(new Error('invalid diagram'));
    render(<ChatMessageContent content={'```mermaid\nnot a diagram\n```'} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('图表暂时无法渲染');
    });
    expect(screen.getByText('not a diagram')).toBeInTheDocument();
  });

  it('copies fenced code blocks to the clipboard and uses the dedicated dark code surface', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { container } = render(
      <ChatMessageContent content={'```rust\nfn main() {}\n```'} />,
    );

    expect(container.querySelector('.bg-code-bg')).not.toBeNull();
    const copyBtn = screen.getByRole('button', { name: '复制代码片段' });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('fn main() {}');
      expect(copyBtn).toHaveTextContent('已复制');
    });
  });
});
