# Chat History Data Contract

> Persisted JSON schema for `chatHistorySegment.messages_json` in `chat-history.sqlite3`. Defined by Task 1.2.1 (Chat Transcript read slice). Task 5.1.1 owns the first real writer and must conform to this contract.

## Ownership

- Reader: `src-tauri/src/services/transcript/store.rs` (`ChatTranscriptStore::list_messages`), Task 1.2.1.
- Writer: Task 5.1.1 (Chat Composer/message persistence). Until it lands, the only producers are test fixtures and the Task 1.4.1 integration-gate fixture writer.
- Any schema evolution must stay readable by the current reader or ship a staged dual-read with removal criteria; there are no down migrations.

## `messages_json` Schema

`messages_json` is a JSON array of `PersistedChatMessage` objects in camelCase. `workspacePath` and `conversationId` are derived from the owning `chatHistory` row scope and are NOT stored inside the JSON.

```jsonc
[
  {
    "id": "message-1",              // required, unique within the conversation
    "role": "user",                 // required: "user" | "assistant"
    "content": "markdown text",     // required string (plain markdown, no structured parts)
    "createdAt": "2026-07-26T00:00:00+00:00", // required ISO-8601 string
    "sequence": 1,                  // required integer; contiguous per conversation, strictly increasing
    "assistant": {                  // optional; assistant messages only
      "triggerMessageId": "message-0",
      "runId": "run-1",
      "attempt": 1,                 // integer >= 1
      "status": "completed",        // "pending" | "thinking" | "streaming" | "awaitingApproval" |
                                    // "toolRunning" | "completed" | "stopped" | "failed"
      "thinking": "…",
      "modelId": "gpt-5-codex",
      "modeId": "agent",            // "agent" | "plan" | "ask"
      "usage": {                    // nullable object
        "inputTokens": 10,
        "outputTokens": 20,
        "totalTokens": 30,
        "elapsedMs": 1200
      },
      "startedAt": "…",             // required string
      "updatedAt": "…",             // required string
      "endedAt": null,              // string | null
      "error": null,                // string | null
      "toolCalls": [                // optional array
        {
          "id": "call-1",
          "assistantMessageId": "message-1",
          "runId": "run-1",
          "attempt": 1,
          "tool": { "id": "…", "label": "…", "description": "…" },
          "inputFields": [ { "name": "…", "label": "…", "value": "…", "sensitive": false } ],
          "approvalReason": "…",
          "status": "succeeded",    // "awaitingApproval" | "approved" | "rejected" | "running" |
                                    // "succeeded" | "failed" | "cancelled"
          "requestedAt": "…",
          "decidedAt": "…",         // string | null
          "startedAt": "…",         // string | null
          "endedAt": "…",           // string | null
          "result": {               // object | null
            "kind": "success",      // "success" | "error" | "denied" | "cancelled"
            "summary": "…",
            "output": null,          // string | null
            "error": null,           // string | null
            "durationMs": 40         // integer >= 0
          }
        }
      ]
    }
  }
]
```

The shapes mirror the frozen domain types: `ChatMessage` (`src/domain/chatTranscript.ts`), `ChatAssistantResponseSnapshot` / `ChatAssistantUsage` (`src/domain/chatStreaming.ts`), and `ChatToolCallSnapshot` (`src/domain/chatTools.ts`).

## Parsing Rules

- Unknown JSON fields are tolerated and ignored (serde default), so additive evolution does not break older readers.
- Missing required fields or invalid enum values make the whole segment corrupt; parsing fails, it is not silently skipped.
- Nullable fields (`usage`, `endedAt`, `error`, tool call timestamps, `result`, `output`) accept JSON `null`. Optional fields (`assistant`, `toolCalls`) may be absent entirely.
- Numbers (`sequence`, `attempt`, usage token counts, `elapsedMs`, `durationMs`) are JSON integers.

## Corruption Semantics

A segment whose `messages_json` cannot be parsed (invalid JSON, missing required field, invalid enum) is a corrupt-segment error:

- The store fails with an `anyhow` error whose message contains only code-owned labels plus the conversation id and segment index — never any part of the JSON payload (serde error details are discarded because they can embed payload values).
- Over IPC this surfaces as the `UNKNOWN_ERROR` envelope from `CommandError::from_anyhow`.
- An empty conversation, an unknown conversation, or a conversation in another workspace is NOT an error: readers return an empty page (Mock parity).

## Read Ordering And Pagination

- Segments are read in `segment_index ASC`; their message arrays are concatenated and sorted by `(sequence ASC, createdAt ASC)`.
- `total` is the flattened message count. `chatHistory.total_message_count`, `active_segment_index`, and `total_segment_count` are unmaintained today and must not be read.
- Transcript cursors are exclusive-end numeric offset strings over the flattened per-conversation sequence (backward pagination, Mock parity): default limit 8, maximum 50.
