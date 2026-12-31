import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, ExternalLink, ImageOff } from 'lucide-react';
import ReactMarkdown, { type Components, type UrlTransform } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { useI18n } from '../../i18n';
import { MermaidDiagram } from './MermaidDiagram';

export function StrictMarkdownContent({ content }: { content: string }) {
  return (
    <div className="min-w-0 break-words text-[13px] leading-6 text-ink-700">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={markdownComponents}
        urlTransform={safeMarkdownUrl}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

const safeMarkdownUrl: UrlTransform = (url, key) => {
  const value = url.trim();
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) {
    return '';
  }
  if (value.startsWith('//')) {
    return `https:${value}`;
  }
  if (/^(?:#|\/(?!\/)|\.\.?\/)/.test(value) || !/^[a-z][a-z\d+.-]*:/i.test(value)) {
    return value;
  }

  const scheme = value.slice(0, value.indexOf(':')).toLocaleLowerCase();
  if (key === 'src') {
    return scheme === 'http' || scheme === 'https' ? value : '';
  }
  return ['http', 'https', 'mailto'].includes(scheme) ? value : '';
};

const markdownComponents: Components = {
  h1: ({ children }) => <h1 className="mb-3 mt-5 text-[18px] font-semibold text-ink-950">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-2 mt-4 text-[16px] font-semibold text-ink-950">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-2 mt-4 text-[14px] font-semibold text-ink-900">{children}</h3>,
  p: ({ children }) => <p className="my-2 whitespace-pre-wrap">{children}</p>,
  ul: ({ children, className }) => (
    <ul className={`my-2 space-y-1 pl-5 ${className?.includes('contains-task-list') ? 'list-none pl-1' : 'list-disc'}`}>
      {children}
    </ul>
  ),
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-sky-400/70 bg-sky-50/60 px-3 py-1 text-ink-muted-600">
      {children}
    </blockquote>
  ),
  a: ({ href, children, ...props }) => {
    if (!href) {
      return <span className="text-ink-muted-500 underline decoration-dotted">{children}</span>;
    }
    const external = /^https?:\/\//i.test(href);
    return (
      <a
        {...props}
        href={href}
        className="inline-flex max-w-full items-baseline gap-1 break-all font-medium text-accent underline decoration-sky-400/60 underline-offset-2 hover:text-accent-hover"
        target={external ? '_blank' : undefined}
        rel={external ? 'noopener noreferrer' : undefined}
      >
        <span>{children}</span>
        {external ? <ExternalLink className="inline shrink-0" size={11} aria-hidden="true" /> : null}
      </a>
    );
  },
  img: ({ src, alt, title }) => <MarkdownImage src={typeof src === 'string' ? src : ''} alt={alt ?? ''} title={title} />,
  pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
  code: ({ children, className, ...props }) => (
    <code
      {...props}
      className={`${className ?? ''} rounded-[4px] bg-surface-raised px-1 py-0.5 font-mono text-[12px] text-ink-900`}
    >
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className="my-3 max-w-full overflow-x-auto rounded-[6px] border border-line-200">
      <table className="w-full min-w-[480px] border-collapse text-left text-[12px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-surface-base text-ink-muted-600">{children}</thead>,
  th: ({ children }) => <th className="border-b border-line-200 px-3 py-2 font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b border-line-100 px-3 py-2 align-top last:border-b-0">{children}</td>,
  hr: () => <hr className="my-4 border-line-200" />,
};

function MarkdownCodeBlock({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const element = Children.toArray(children).find((child) => isValidElement(child));
  if (!isValidElement<{ className?: string; children?: ReactNode }>(element)) {
    return <pre className="my-3 overflow-x-auto rounded-[7px] bg-code-bg p-3 text-ink-on-dark-100">{children}</pre>;
  }

  const source = String(element.props.children ?? '').replace(/\n$/, '');
  const language = /(?:^|\s)language-([^\s]+)/.exec(element.props.className ?? '')?.[1] ?? '';
  if (language.toLocaleLowerCase() === 'mermaid') {
    return <MermaidDiagram source={source} />;
  }

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(source);
        setCopied(true);
      }
    } catch {
      // Clipboard write may be blocked by host permissions; fail quietly.
    }
  };

  return (
    <div className="my-3 max-w-full overflow-hidden rounded-[8px] border border-code-border bg-code-bg">
      <div className="flex h-8 items-center justify-between border-b border-code-border px-3 text-[10.5px] font-medium text-ink-on-dark-200/75">
        <span className="font-mono uppercase tracking-wide">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={t('components.markdown.copyCodeAria')}
          className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-ink-on-dark-200/80 transition hover:bg-white/10 hover:text-white"
        >
          {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
          <span>{copied ? t('components.markdown.copiedCode') : t('components.markdown.copyCode')}</span>
        </button>
      </div>
      <pre className="max-w-full overflow-x-auto p-3 text-[12px] leading-5 text-ink-on-dark-100">
        <code className="font-mono">{source}</code>
      </pre>
    </div>
  );
}

function MarkdownImage({ src, alt, title }: { src: string; alt: string; title?: string }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <span
        className="my-3 flex min-h-24 items-center justify-center gap-2 rounded-[7px] border border-dashed border-line-300 bg-surface-base px-4 text-[11px] text-ink-muted-500"
        role="img"
        aria-label={alt || t('components.markdown.imageFailed')}
      >
        <ImageOff size={16} aria-hidden="true" />
        {alt || t('components.markdown.imageFailed')}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      title={title}
      loading="lazy"
      className="my-3 block max-h-[420px] w-auto max-w-full rounded-[7px] border border-line-200 object-contain"
      onError={() => setFailed(true)}
    />
  );
}
