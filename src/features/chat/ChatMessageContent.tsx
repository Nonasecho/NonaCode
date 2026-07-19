import { StrictMarkdownContent } from '../../shared/markdown/MarkdownContent';

export function ChatMessageContent({ content }: { content: string }) {
  return <StrictMarkdownContent content={content} />;
}
