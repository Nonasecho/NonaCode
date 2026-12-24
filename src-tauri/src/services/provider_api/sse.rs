//! Server-Sent Events frame parser (Task 5.3.1).
//!
//! Provider streaming (OpenAI Chat Completions, Anthropic Messages) arrives as
//! SSE: `event:`/`data:` lines terminated by blank lines. This module parses a
//! raw byte buffer incrementally, returning complete frames and the unconsumed
//! remainder for the next chunk. It never inspects JSON payloads or redacts
//! their content — that is the provider adapter's job. Only the buffer split is
//! performed here, so unit tests can use synthetic payloads freely.

/// A parsed SSE frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SseFrame {
    /// `event: <name>` value, if any. `None` for OpenAI-style streams that
    /// only emit `data:` lines.
    pub event: Option<String>,
    /// Concatenated `data:` payload (JSON text), with one space of leading
    /// whitespace per `data:` line stripped (the spec-mandated single space).
    pub data: String,
}

/// Parse a raw SSE text buffer into frames. Splits on blank lines (`\n\n`).
/// Returns `(frames, remaining_buffer)`: the remaining text is the trailing
/// bytes after the last blank-line boundary, kept for the next chunk append.
///
/// Parsing rules (W3C EventSource, applied minimally):
/// - `event: name` sets the frame's event field.
/// - `data: payload` appends to the frame's data field (multiple `data:` lines
///   are joined with `\n`). A single leading space after the colon is stripped.
/// - `:` starts a comment line (heartbeat); skipped.
/// - A blank line terminates the current frame.
/// - Lines may end with `\r\n` (CRLF); the trailing `\r` is stripped.
/// - An unterminated frame (no trailing blank line) is returned in `remaining`.
pub fn parse_sse_buffer(buffer: &str) -> (Vec<SseFrame>, String) {
    let mut frames = Vec::new();
    let mut event: Option<String> = None;
    let mut data_lines: Vec<String> = Vec::new();
    let mut last_boundary = 0usize;

    // Walk byte offsets to record where each complete frame ended. We split on
    // the input rather than allocating a Vec<&str> upfront so the remaining
    // slice is a sub-slice of the original string (no copy until the return).
    let bytes = buffer.as_bytes();
    let mut line_start = 0usize;
    let mut idx = 0usize;
    while idx < bytes.len() {
        if bytes[idx] == b'\n' {
            let line_end = if idx > 0 && bytes[idx - 1] == b'\r' {
                idx - 1
            } else {
                idx
            };
            let line = &buffer[line_start..line_end];

            if line.is_empty() {
                // Blank line: frame boundary. Only emit a frame if the buffer
                // accumulated any state; a heartbeat sequence of blank lines
                // must not produce empty frames.
                if event.is_some() || !data_lines.is_empty() {
                    frames.push(SseFrame {
                        event: event.take(),
                        data: std::mem::take(&mut data_lines).join("\n"),
                    });
                }
                last_boundary = idx + 1;
            } else if let Some(stripped) = line.strip_prefix(':') {
                // Comment / heartbeat. Discarded; per the spec it resets nothing.
                let _ = stripped;
            } else if let Some(rest) = line.strip_prefix("event:") {
                event = Some(strip_leading_space(rest).to_string());
            } else if let Some(rest) = line.strip_prefix("data:") {
                data_lines.push(strip_leading_space(rest).to_string());
            }
            // Unknown field names (`id:`, `retry:`) are ignored.

            line_start = idx + 1;
        }
        idx += 1;
    }

    // Whatever follows the last blank line (or the whole buffer if there was
    // none) is incomplete and stays for the next chunk.
    let remaining = buffer[last_boundary..].to_string();
    (frames, remaining)
}

/// Strip the single leading space that the SSE spec permits after a colon. A
/// field line may also have no space at all, or the data itself starts with a
/// space (in which case only the first is stripped).
fn strip_leading_space(value: &str) -> &str {
    value.strip_prefix(' ').unwrap_or(value)
}

/// Incremental UTF-8 decoder for chunked HTTP byte streams.
///
/// Holds up to 3 trailing bytes when a multi-byte UTF-8 code point (such as CJK
/// text or emoji) is split across two network chunks, instead of corrupting it
/// into U+FFFD like per-chunk `String::from_utf8_lossy` does. Truly invalid
/// byte sequences still degrade to U+FFFD so decoding never fails a stream.
#[derive(Debug, Default)]
pub struct Utf8StreamDecoder {
    pending: Vec<u8>,
}

impl Utf8StreamDecoder {
    pub fn push(&mut self, chunk: &[u8], out: &mut String) {
        if chunk.is_empty() {
            return;
        }
        self.pending.extend_from_slice(chunk);
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(valid) => {
                    out.push_str(valid);
                    self.pending.clear();
                    break;
                }
                Err(error) => {
                    let valid_up_to = error.valid_up_to();
                    if valid_up_to > 0 {
                        // SAFETY: `valid_up_to` is guaranteed valid UTF-8.
                        let prefix =
                            std::str::from_utf8(&self.pending[..valid_up_to]).unwrap_or_default();
                        out.push_str(prefix);
                    }
                    match error.error_len() {
                        Some(invalid_len) => {
                            out.push('\u{FFFD}');
                            self.pending.drain(..valid_up_to + invalid_len);
                        }
                        None => {
                            // Incomplete trailing multi-byte sequence; keep for next chunk.
                            self.pending.drain(..valid_up_to);
                            break;
                        }
                    }
                }
            }
        }
    }

    pub fn finish(&mut self, out: &mut String) {
        if !self.pending.is_empty() {
            out.push_str(&String::from_utf8_lossy(&self.pending));
            self.pending.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_sse_buffer, Utf8StreamDecoder};

    #[test]
    fn parses_openai_style_data_frames() {
        let buffer = "data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\n\
                      data: [DONE]\n\n";
        let (frames, remaining) = parse_sse_buffer(buffer);
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0].event, None);
        assert_eq!(
            frames[0].data,
            r#"{"choices":[{"delta":{"content":"Hi"}}]}"#
        );
        assert_eq!(frames[1].event, None);
        assert_eq!(frames[1].data, "[DONE]");
        assert!(remaining.is_empty());
    }

    #[test]
    fn parses_anthropic_style_event_frames() {
        let buffer = "event: content_block_delta\n\
                      data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Hi\"}}\n\n\
                      event: message_stop\n\
                      data: {\"type\":\"message_stop\"}\n\n";
        let (frames, remaining) = parse_sse_buffer(buffer);
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0].event.as_deref(), Some("content_block_delta"));
        assert!(frames[0].data.contains("text_delta"));
        assert_eq!(frames[1].event.as_deref(), Some("message_stop"));
        assert!(remaining.is_empty());
    }

    #[test]
    fn retains_an_incomplete_trailing_frame() {
        // First frame complete, second frame has no trailing blank line.
        let buffer = "data: first\n\ndata: second";
        let (frames, remaining) = parse_sse_buffer(buffer);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].data, "first");
        assert_eq!(remaining, "data: second");
    }

    #[test]
    fn joins_multiple_data_lines_with_newlines() {
        let buffer = "data: line1\ndata: line2\n\n";
        let (frames, _) = parse_sse_buffer(buffer);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].data, "line1\nline2");
    }

    #[test]
    fn skips_comment_heartbeat_lines() {
        let buffer = ": heartbeat\n\ndata: payload\n\n";
        let (frames, _) = parse_sse_buffer(buffer);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].data, "payload");
    }

    #[test]
    fn handles_crlf_line_endings() {
        let buffer = "data: payload\r\n\r\n";
        let (frames, _) = parse_sse_buffer(buffer);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].data, "payload");
    }

    #[test]
    fn does_not_emit_empty_frames_for_consecutive_blank_lines() {
        let buffer = "data: a\n\n\n\ndata: b\n\n";
        let (frames, _) = parse_sse_buffer(buffer);
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0].data, "a");
        assert_eq!(frames[1].data, "b");
    }

    #[test]
    fn appends_across_chunks_via_remaining() {
        // Simulate two network chunks: the first leaves an incomplete frame.
        let chunk1 = "data: par";
        let (frames1, remaining1) = parse_sse_buffer(chunk1);
        assert!(frames1.is_empty());
        let mut buffer = remaining1;
        buffer.push_str("tial\n\n");
        let (frames2, remaining2) = parse_sse_buffer(&buffer);
        assert_eq!(frames2.len(), 1);
        assert_eq!(frames2[0].data, "partial");
        assert!(remaining2.is_empty());
    }

    #[test]
    fn preserves_leading_double_space_in_data() {
        // Spec: only one leading space is stripped. "data:  x" → " x".
        let buffer = "data:  spaced\n\n";
        let (frames, _) = parse_sse_buffer(buffer);
        assert_eq!(frames[0].data, " spaced");
    }

    #[test]
    fn empty_buffer_yields_no_frames() {
        let (frames, remaining) = parse_sse_buffer("");
        assert!(frames.is_empty());
        assert!(remaining.is_empty());
    }

    #[test]
    fn utf8_stream_decoder_preserves_multibyte_chars_split_across_chunks() {
        let payload = "data: 你好世界🚀\n\n";
        let bytes = payload.as_bytes();
        let mut decoder = Utf8StreamDecoder::default();
        let mut out = String::new();
        // Feed one byte at a time so every multi-byte UTF-8 sequence is split.
        for byte in bytes {
            decoder.push(&[*byte], &mut out);
        }
        decoder.finish(&mut out);
        assert_eq!(out, payload);
    }

    #[test]
    fn utf8_stream_decoder_replaces_invalid_bytes_without_corrupting_neighbors() {
        let mut decoder = Utf8StreamDecoder::default();
        let mut out = String::new();
        decoder.push(&[b'A', 0xFF, 0xE4], &mut out);
        decoder.push(&[0xB8, 0xAD, b'B'], &mut out);
        decoder.finish(&mut out);
        assert_eq!(out, "A\u{FFFD}中B");
    }
}
