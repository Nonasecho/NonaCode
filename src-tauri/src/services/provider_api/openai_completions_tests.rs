//! Unit tests for `openai_completions.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use super::*;
    use crate::services::provider_api::ProviderImageBlock;

    #[test]
    fn text_delta_decodes() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{"content":"Hello"}}]}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::TextDelta("Hello".to_string()))
        );
    }

    #[test]
    fn empty_delta_is_skipped() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{}}]}"#.to_string(),
        };
        assert!(decode_frame(&frame).is_none());
    }

    #[test]
    fn done_marker_decodes() {
        let frame = SseFrame {
            event: None,
            data: "[DONE]".to_string(),
        };
        assert_eq!(decode_frame(&frame), Some(ProviderChunk::Done));
    }

    /// `finish_reason` on the last delta (item 2): `length` (truncation) and
    /// `stop` (normal) pass through; `tool_calls` is consumed by the tool-call
    /// accumulator, so it is filtered out of the StopReason stream.
    #[test]
    fn finish_reason_extraction_passes_length_but_filters_tool_calls() {
        let length = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"finish_reason":"length","delta":{}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&length), Some("length".to_string()));
        let stop = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"finish_reason":"stop","delta":{}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&stop), Some("stop".to_string()));
        // tool_calls batch close is handled by the accumulator alone.
        let tools = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"finish_reason":"tool_calls","delta":{}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&tools), None);
        // The sentinel and frames without a choice are skipped.
        let done = SseFrame {
            event: None,
            data: "[DONE]".to_string(),
        };
        assert_eq!(extract_finish_reason(&done), None);
        let plain = SseFrame {
            event: None,
            data: r#"{"choices":[{"index":0,"delta":{"content":"Hi"}}]}"#.to_string(),
        };
        assert_eq!(extract_finish_reason(&plain), None);
    }

    #[test]
    fn usage_decodes() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":20,"total_tokens":30}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 10,
                output_tokens: 20,
                total_tokens: 30,
            })
        );
    }

    /// Reasoning models stream their chain-of-thought in `reasoning_content`
    /// (6.2, e.g. DeepSeek); surfaced as `ThinkingDelta` before any content.
    #[test]
    fn reasoning_content_decodes_as_thinking_delta() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"reasoning_content":"Reflecting…"}}]}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::ThinkingDelta("Reflecting…".to_string()))
        );
        // Empty reasoning is skipped (no spurious event).
        let empty = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"reasoning_content":""}}]}"#.to_string(),
        };
        assert_eq!(decode_frame(&empty), None);
        // A frame with both thinking and content yields thinking first.
        let both = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"reasoning_content":"R","content":"C"}}]}"#.to_string(),
        };
        assert_eq!(
            decode_frame(&both),
            Some(ProviderChunk::ThinkingDelta("R".to_string()))
        );
    }

    #[test]
    fn chunk_with_both_content_and_usage_keeps_the_delta() {
        let frame = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"content":"Hi"}}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::TextDelta("Hi".to_string()))
        );
    }

    #[test]
    fn chat_completions_url_appends_to_the_root() {
        assert_eq!(
            chat_completions_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://proxy.example.test/v1/"),
            "https://proxy.example.test/v1/chat/completions"
        );
    }

    #[test]
    fn stream_body_preserves_optional_system_semantics() {
        let route = test_route();
        let none = ProviderRequest {
            messages: vec![user_message()],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };
        let blank = ProviderRequest {
            system: Some("  ".to_string()),
            ..none.clone()
        };
        let with_system = ProviderRequest {
            system: Some("You are concise.".to_string()),
            ..none.clone()
        };
        assert_eq!(stream_body(&route, &none)["messages"][0]["role"], "user");
        assert_eq!(
            stream_body(&route, &blank)["messages"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            stream_body(&route, &with_system)["messages"][0]["role"],
            "system"
        );
        assert_eq!(
            stream_body(&route, &with_system)["messages"][1]["content"],
            "hello"
        );
        assert_eq!(stream_body(&route, &none)["model"], "test-model");
    }

    fn test_route() -> ResolvedModelRoute {
        ResolvedModelRoute {
            provider_id: "test-provider".to_string(),
            model_id: "test-model".to_string(),
            base_url: "https://example.test/v1".to_string(),
            protocol: crate::model_protocol_catalog::ModelProtocol::OpenAiCompletions,
            api_key: "secret".to_string(),
            proxy: crate::services::provider_http::ProviderProxy::default(),
            max_tokens: None,
            temperature: None,
            top_p: None,
        }
    }

    /// The model's configured sampling defaults map onto Chat Completions'
    /// top-level `temperature` / `top_p` keys; `None` never emits the key
    /// (§14.10 sampling-parameter wiring).
    #[test]
    fn model_sampling_overrides_the_request_body() {
        let mut route = test_route();
        let request = ProviderRequest {
            messages: vec![user_message()],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };

        route.temperature = Some(0.2);
        route.top_p = Some(0.9);
        let body = stream_body(&route, &request);
        assert_eq!(body["temperature"], 0.2);
        assert_eq!(body["top_p"], 0.9);

        route.temperature = None;
        route.top_p = None;
        let body = stream_body(&route, &request);
        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
    }

    #[test]
    fn stream_body_forwards_configured_max_tokens() {
        let mut route = test_route();
        let req = ProviderRequest {
            messages: vec![ProviderMessage::text("user", "hi")],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };
        assert!(stream_body(&route, &req).get("max_tokens").is_none());
        route.max_tokens = Some(8192);
        assert_eq!(stream_body(&route, &req)["max_tokens"], 8192);
    }

    #[test]
    fn tool_call_deltas_accumulate_until_finish_reason() {
        let mut accumulator = ToolCallAccumulator::default();

        // First fragment: id + name for index 0.
        let first = ToolCallDelta {
            index: Some(0),
            id: Some("call_1".to_string()),
            function: Some(ToolCallFunction {
                name: Some("filesystem.read".to_string()),
                arguments: Some(r#"{"path":""#.to_string()),
            }),
        };
        assert!(accumulator.feed(&[first], None).is_empty());

        // Second fragment: the rest of the arguments.
        let second = ToolCallDelta {
            index: Some(0),
            id: None,
            function: Some(ToolCallFunction {
                name: None,
                arguments: Some(r#""}"#.to_string()),
            }),
        };
        assert!(accumulator.feed(&[second], None).is_empty());

        // finish_reason: tool_calls emits the completed batch.
        let calls = accumulator.feed(&[], Some("tool_calls"));
        assert_eq!(
            calls,
            vec![ProviderToolCall {
                id: "call_1".to_string(),
                name: "filesystem.read".to_string(),
                arguments: r#"{"path":""#.to_string() + r#""}"#,
            }]
        );
        // The accumulator is drained; a repeated finish emits nothing.
        assert!(accumulator.feed(&[], Some("tool_calls")).is_empty());
    }

    #[test]
    fn project_messages_serializes_tool_result_and_tool_calls() {
        let messages = vec![
            ProviderMessage::text("user", "hi"),
            ProviderMessage::assistant_with_tool_calls(
                "",
                vec![ProviderToolCall {
                    id: "call_1".to_string(),
                    name: "filesystem.read".to_string(),
                    arguments: r#"{"path":"a.txt"}"#.to_string(),
                }],
            ),
            ProviderMessage::tool_result("call_1", r#"{"content":"x"}"#),
        ];
        let projected = project_messages(&messages);
        assert_eq!(projected[0]["role"], "user");
        assert_eq!(projected[1]["role"], "assistant");
        assert_eq!(projected[1]["tool_calls"][0]["id"], "call_1");
        assert_eq!(
            projected[1]["tool_calls"][0]["function"]["name"],
            "filesystem.read"
        );
        assert_eq!(projected[2]["role"], "tool");
        assert_eq!(projected[2]["tool_call_id"], "call_1");
        assert_eq!(
            projected[2]["content"],
            r#"{"content":"x"}"#
        );
    }

    #[test]
    fn project_messages_emits_vision_image_url_parts() {
        let mut message = ProviderMessage::text("user", "what is this");
        message.image_blocks = vec![ProviderImageBlock {
            media_type: "image/jpeg".to_string(),
            bytes: vec![0xFF, 0xD8, 0xFF, 0xE0],
        }];
        let projected = project_messages(&[message]);
        assert_eq!(projected[0]["role"], "user");
        let content = &projected[0]["content"];
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[0]["text"], "what is this");
        assert_eq!(content[1]["type"], "image_url");
        assert_eq!(content[1]["image_url"]["url"].as_str().unwrap(), "data:image/jpeg;base64,/9j/4A==");
    }

    fn user_message() -> ProviderMessage {
        ProviderMessage::text("user", "hello")
    }

    #[test]
    fn usage_normalizes_total_tokens_to_input_plus_output() {
        // Relays that omit total_tokens (0) or include extra reasoning/cached
        // breakdown in total_tokens must still emit total == input + output.
        let omitted = SseFrame {
            event: None,
            data: r#"{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":8}}"#.to_string(),
        };
        assert_eq!(
            decode_frames(&omitted),
            vec![ProviderChunk::Usage {
                input_tokens: 12,
                output_tokens: 8,
                total_tokens: 20,
            }]
        );
        let mismatched = SseFrame {
            event: None,
            data: r#"{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":8,"total_tokens":99}}"#.to_string(),
        };
        assert_eq!(
            decode_frames(&mismatched),
            vec![ProviderChunk::Usage {
                input_tokens: 12,
                output_tokens: 8,
                total_tokens: 20,
            }]
        );
    }

    #[test]
    fn decode_frames_preserves_thinking_content_and_usage_on_same_frame() {
        let combined = SseFrame {
            event: None,
            data: r#"{"choices":[{"delta":{"reasoning_content":"R","content":"C"}}],"usage":{"prompt_tokens":3,"completion_tokens":4}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frames(&combined),
            vec![
                ProviderChunk::ThinkingDelta("R".to_string()),
                ProviderChunk::TextDelta("C".to_string()),
                ProviderChunk::Usage {
                    input_tokens: 3,
                    output_tokens: 4,
                    total_tokens: 7,
                },
            ]
        );
    }

    #[test]
    fn decode_frames_surfaces_mid_stream_error_frame() {
        let err_frame = SseFrame {
            event: None,
            data: r#"{"error":{"message":"Quota exceeded","code":"insufficient_quota"}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frames(&err_frame),
            vec![ProviderChunk::Error("insufficient_quota".to_string())]
        );
    }

