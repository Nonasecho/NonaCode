//! Unit tests for `anthropic_messages.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use super::*;

    #[test]
    fn text_delta_decodes() {
        let frame = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::TextDelta("Hi".to_string()))
        );
    }

    /// Extended thinking (6.2): `thinking_delta` blocks stream the model's
    /// reasoning, mapped to `ThinkingDelta`.
    #[test]
    fn thinking_delta_decodes() {
        let frame = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Let me reason…"}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::ThinkingDelta("Let me reason…".to_string()))
        );
        // An empty thinking block yields nothing (no spurious event).
        let empty = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":""}}"#
                .to_string(),
        };
        assert_eq!(decode_frame(&empty), None);
    }

    #[test]
    fn message_stop_decodes() {
        let frame = SseFrame {
            event: Some("message_stop".to_string()),
            data: r#"{"type":"message_stop"}"#.to_string(),
        };
        assert_eq!(decode_frame(&frame), Some(ProviderChunk::Done));
    }

    /// `message_delta` carries the final stop reason (item 2); extraction
    /// reads it off the delta and ignores any other frame type.
    #[test]
    fn message_delta_yields_the_stop_reason() {
        let delta = SseFrame {
            event: Some("message_delta".to_string()),
            data: r#"{"type":"message_delta","delta":{"stop_reason":"max_tokens"}}"#.to_string(),
        };
        assert_eq!(
            extract_stop_reason(&delta),
            Some("max_tokens".to_string())
        );
        // A delta without a reason yields nothing, as does any other type.
        let plain = SseFrame {
            event: Some("message_delta".to_string()),
            data: r#"{"type":"message_delta","delta":{"stop_reason":null}}"#.to_string(),
        };
        assert_eq!(extract_stop_reason(&plain), None);
        let started = SseFrame {
            event: Some("message_start".to_string()),
            data: r#"{"type":"message_start","message":{}}"#.to_string(),
        };
        assert_eq!(extract_stop_reason(&started), None);
    }

    #[test]
    fn message_start_usage_decodes() {
        let frame = SseFrame {
            event: Some("message_start".to_string()),
            data: r#"{"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":5,"output_tokens":0}}}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 5,
                output_tokens: 0,
                total_tokens: 5,
            })
        );
    }

    #[test]
    fn error_decodes_without_leaking_the_body() {
        let frame = SseFrame {
            event: Some("error".to_string()),
            data: r#"{"type":"error","error":{"type":"overloaded_error","message":"secret"}}"#
                .to_string(),
        };
        // The secret message must never surface; only the code-owned label.
        match decode_frame(&frame) {
            Some(ProviderChunk::Error(label)) => assert_eq!(label, "provider_error"),
            other => panic!("expected error chunk, got {other:?}"),
        }
    }

    #[test]
    fn ping_is_skipped() {
        let frame = SseFrame {
            event: Some("ping".to_string()),
            data: r#"{"type":"ping"}"#.to_string(),
        };
        assert!(decode_frame(&frame).is_none());
    }

    #[test]
    fn messages_url_never_doubles_the_version_prefix() {
        assert_eq!(
            messages_url("https://api.anthropic.com"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            messages_url("https://api.anthropic.com/v1"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            messages_url("https://proxy.example.test/anthropic/v1/"),
            "https://proxy.example.test/anthropic/v1/messages"
        );
    }

    #[test]
    fn stream_body_preserves_optional_system_semantics() {
        let route = test_route();
        let none = ProviderRequest {
            messages: vec![],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };
        let with_system = ProviderRequest {
            system: Some("You are concise.".to_string()),
            ..none.clone()
        };
        assert!(stream_body(&route, &none).get("system").is_none());
        assert_eq!(
            stream_body(&route, &with_system)["system"][0]["type"],
            "text"
        );
        assert_eq!(
            stream_body(&route, &with_system)["system"][0]["text"],
            "You are concise."
        );
        // Cache breakpoint on the stable system prefix (6.1).
        assert_eq!(
            stream_body(&route, &with_system)["system"][0]["cache_control"]["type"],
            "ephemeral"
        );
        assert_eq!(stream_body(&route, &none)["model"], "test-model");
    }

    #[test]
    fn tool_use_block_accumulates_across_frames() {
        let mut accumulator = ToolUseAccumulator::default();
        let start = SseFrame {
            event: Some("content_block_start".to_string()),
            data: r#"{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"filesystem.write"}}"#
                .to_string(),
        };
        assert!(accumulator.feed(&start).is_none());

        let delta1 = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\""}}"#
                .to_string(),
        };
        assert!(accumulator.feed(&delta1).is_none());
        let delta2 = SseFrame {
            event: Some("content_block_delta".to_string()),
            data: r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"a.txt\"}"}}"#
                .to_string(),
        };
        assert!(accumulator.feed(&delta2).is_none());

        let stop = SseFrame {
            event: Some("content_block_stop".to_string()),
            data: r#"{"type":"content_block_stop","index":0}"#.to_string(),
        };
        assert_eq!(
            accumulator.feed(&stop),
            Some(ProviderToolCall {
                id: "toolu_1".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"a.txt"}"#.to_string(),
            })
        );
        // The block is consumed; a second stop emits nothing.
        assert!(accumulator.feed(&stop).is_none());
    }

    #[test]
    fn project_messages_serializes_tool_result_and_calls() {
        let messages = vec![
            ProviderMessage::text("user", "hi"),
            ProviderMessage::assistant_with_tool_calls(
                "",
                vec![ProviderToolCall {
                    id: "toolu_1".to_string(),
                    name: "filesystem.read".to_string(),
                    arguments: r#"{"path":"a.txt"}"#.to_string(),
                }],
            ),
            ProviderMessage::tool_result("toolu_1", r#"{"content":"x"}"#),
        ];
        let projected = project_messages(&messages);
        assert_eq!(projected[0]["role"], "user");
        // The assistant tool_use block carries the call id + parsed input.
        assert_eq!(projected[1]["content"][0]["type"], "tool_use");
        assert_eq!(projected[1]["content"][0]["id"], "toolu_1");
        assert_eq!(projected[1]["content"][0]["name"], "filesystem.read");
        assert_eq!(projected[1]["content"][0]["input"]["path"], "a.txt");
        // The tool result is a user message with a tool_result block.
        assert_eq!(projected[2]["role"], "user");
        assert_eq!(projected[2]["content"][0]["type"], "tool_result");
        assert_eq!(projected[2]["content"][0]["tool_use_id"], "toolu_1");
    }

    #[test]
    fn project_messages_emits_image_blocks_with_base64_source() {
        // A real 1x1 PNG: base64 begins with the well-known PNG magic
        // (iVBORw0KGgo) so the assertion pins the exact encoding.
        // Shared with the OpenAI adapter tests (kept inline for locality).
        const REAL_PNG: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49,
            0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
            0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44,
            0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D,
            0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42,
            0x60, 0x82,
        ];
        let mut message = ProviderMessage::text("user", "see this");
        message.image_blocks = vec![ProviderImageBlock {
            media_type: "image/png".to_string(),
            bytes: REAL_PNG.to_vec(),
        }];
        let projected = project_messages(&[message]);
        assert_eq!(projected[0]["role"], "user");
        let content = &projected[0]["content"];
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[0]["text"], "see this");
        assert_eq!(content[1]["type"], "image");
        assert_eq!(content[1]["source"]["type"], "base64");
        assert_eq!(content[1]["source"]["media_type"], "image/png");
        let data = content[1]["source"]["data"].as_str().unwrap();
        assert!(data.starts_with("iVBORw0KG"), "base64 of PNG magic");
    }

    #[test]
    fn project_messages_preserves_assistant_text_alongside_tool_use_blocks() {
        let message = ProviderMessage::assistant_with_tool_calls(
            "Let me inspect the workspace first.".to_string(),
            vec![ProviderToolCall {
                id: "toolu_42".to_string(),
                name: "workspace.inspect".to_string(),
                arguments: r#"{"depth":2}"#.to_string(),
            }],
        );
        let projected = project_messages(&[message]);
        assert_eq!(projected[0]["role"], "assistant");
        let content = projected[0]["content"].as_array().unwrap();
        assert_eq!(content.len(), 2);
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[0]["text"], "Let me inspect the workspace first.");
        assert_eq!(content[1]["type"], "tool_use");
        assert_eq!(content[1]["id"], "toolu_42");
    }

    fn test_route() -> ResolvedModelRoute {
        ResolvedModelRoute {
            provider_id: "test-provider".to_string(),
            model_id: "test-model".to_string(),
            base_url: "https://example.test".to_string(),
            protocol: crate::model_protocol_catalog::ModelProtocol::AnthropicMessages,
            api_key: "secret".to_string(),
            proxy: crate::services::provider_http::ProviderProxy::default(),
            max_tokens: None,
            temperature: None,
            top_p: None,
        }
    }

    #[test]
    fn stream_body_uses_configured_max_tokens_or_default() {
        let mut route = test_route();
        let req = ProviderRequest {
            messages: vec![ProviderMessage::text("user", "hi")],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };
        assert_eq!(stream_body(&route, &req)["max_tokens"], 4096);
        route.max_tokens = Some(8192);
        assert_eq!(stream_body(&route, &req)["max_tokens"], 8192);
    }

    /// The model's configured sampling defaults map onto Anthropic's
    /// top-level `temperature` / `top_p` keys; `None` never emits the key
    /// (§14.10 sampling-parameter wiring).
    #[test]
    fn model_sampling_overrides_the_request_body() {
        let mut route = test_route();
        let request = ProviderRequest {
            messages: vec![ProviderMessage::text("user", "hello")],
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
