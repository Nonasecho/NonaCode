import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../../i18n';

export type DiagramState =
  | { status: 'loading'; svg: null }
  | { status: 'ready'; svg: string }
  | { status: 'error'; svg: null };

type MermaidTheme = 'dark' | 'neutral';

function readMermaidTheme(): MermaidTheme {
  if (typeof document === 'undefined') {
    return 'neutral';
  }
  return document.documentElement.dataset.appTheme === 'dark' ? 'dark' : 'neutral';
}

function useMermaidTheme(): MermaidTheme {
  const [theme, setTheme] = useState<MermaidTheme>(readMermaidTheme);

  useEffect(() => {
    setTheme(readMermaidTheme());
    if (typeof MutationObserver === 'undefined') {
      return undefined;
    }
    const observer = new MutationObserver(() => {
      setTheme(readMermaidTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-app-theme'],
    });
    return () => observer.disconnect();
  }, []);

  return theme;
}

export function MermaidDiagram({ source }: { source: string }) {
  const { t } = useI18n();
  const reactId = useId();
  const diagramId = `mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const mermaidTheme = useMermaidTheme();
  const renderVersion = useRef(0);
  const [state, setState] = useState<DiagramState>({ status: 'loading', svg: null });

  useEffect(() => {
    let active = true;
    renderVersion.current += 1;
    const renderId = `${diagramId}-${renderVersion.current}`;
    setState({ status: 'loading', svg: null });

    void renderDiagram(renderId, source, mermaidTheme)
      .then((svg) => {
        if (active) {
          setState({ status: 'ready', svg });
        }
      })
      .catch(() => {
        if (active) {
          setState({ status: 'error', svg: null });
        }
      });

    return () => {
      active = false;
    };
  }, [diagramId, mermaidTheme, source]);

  if (state.status === 'error') {
    return (
      <div className="my-3 overflow-hidden rounded-[7px] border border-rose-200 bg-rose-50" role="alert">
        <p className="px-3 py-2 text-[11px] font-medium text-rose-700">{t('components.markdown.mermaidError')}</p>
        <pre className="max-h-48 overflow-auto border-t border-rose-100 px-3 py-2 text-[11px] leading-5 text-rose-900">
          {source}
        </pre>
      </div>
    );
  }

  if (state.status === 'loading') {
    return (
      <div
        className="my-3 flex min-h-32 items-center justify-center rounded-[7px] border border-line-200 bg-surface-base text-[11px] text-ink-muted-500"
        aria-label={t('components.markdown.mermaidLoading')}
        aria-busy="true"
      >
        {t('components.markdown.mermaidLoading')}
      </div>
    );
  }

  return (
    <div
      className="mermaid-diagram my-3 overflow-x-auto rounded-[7px] border border-line-200 bg-surface p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:min-w-[520px] [&_svg]:max-w-none"
      aria-label={t('components.markdown.mermaidAria')}
      dangerouslySetInnerHTML={{ __html: state.svg }}
    />
  );
}

async function renderDiagram(id: string, source: string, mermaidTheme: MermaidTheme): Promise<string> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: mermaidTheme,
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
  });
  const rendered = await mermaid.render(id, source);
  return rendered.svg;
}
