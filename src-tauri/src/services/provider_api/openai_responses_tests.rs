//! Unit tests for `openai_responses.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

    use super::*;
    use crate::services::provider_api::ProviderImageBlock;
    use std::collections::HashMap;

    fn decode(frame: &SseFrame) -> Option<ProviderChunk> {
        decode_frame(frame, &mut HashMap::new())
    }

    #[test]
    fn text_delta_decodes() {
        let frame = SseFrame {
            event: Some("response.output_text.delta".to_string()),
            data: r#"{"type":"response.output_text.delta","delta":"Hello"}"#.to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::TextDelta("Hello".to_string()))
        );
    }

    /// Reasoning summary (6.2): Responses models stream their chain-of-thought
    /// on `response.reasoning_summary_text.delta`, surfaced as ThinkingDelta.
    #[test]
    fn reasoning_summary_delta_decodes_as_thinking_delta() {
        let frame = SseFrame {
            event: Some("response.reasoning_summary_text.delta".to_string()),
            data: r#"{"type":"response.reasoning_summary_text.delta","delta":"Thinking…"}"#.to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::ThinkingDelta("Thinking…".to_string()))
        );
        let empty = SseFrame {
            event: Some("response.reasoning_summary_text.delta".to_string()),
            data: r#"{"type":"response.reasoning_summary_text.delta","delta":""}"#.to_string(),
        };
        assert_eq!(decode(&empty), None);
    }

    #[test]
    fn function_call_arguments_done_emits_tool_call() {
        // The added item records the name; the arguments.done picks it up.
        let mut names = HashMap::new();
        let added = SseFrame {
            event: Some("response.output_item.added".to_string()),
            data: r#"{"type":"response.output_item.added","item":{"type":"function_call","call_id":"fc_1","name":"filesystem.write"}}"#
                .to_string(),
        };
        assert!(decode_frame(&added, &mut names).is_none());
        let done = SseFrame {
            event: Some("response.function_call_arguments.done".to_string()),
            data: r#"{"type":"response.function_call_arguments.done","call_id":"fc_1","arguments":"{\"path\":\"a.txt\"}"}"#
                .to_string(),
        };
        assert_eq!(
            decode_frame(&done, &mut names),
            Some(ProviderChunk::ToolCall {
                call_id: "fc_1".to_string(),
                name: "filesystem.write".to_string(),
                arguments: r#"{"path":"a.txt"}"#.to_string(),
            })
        );
        // The name is consumed — a second done without an added is dropped.
        assert!(decode_frame(&done, &mut names).is_none());
    }

    #[test]
    fn completed_carries_usage_then_done() {
        let frame = SseFrame {
            event: Some("response.completed".to_string()),
            data: r#"{"type":"response.completed","response":{"usage":{"input_tokens":7,"output_tokens":3}}}"#
                .to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::Usage {
                input_tokens: 7,
                output_tokens: 3,
                total_tokens: 10,
            })
        );
        let bare = SseFrame {
            event: Some("response.completed".to_string()),
            data: r#"{"type":"response.completed","response":{}}"#.to_string(),
        };
        assert_eq!(decode(&bare), Some(ProviderChunk::Done));
    }

    #[test]
    fn error_frame_is_an_error() {
        let frame = SseFrame {
            event: Some("error".to_string()),
            data: r#"{"type":"error","message":"secret"}"#.to_string(),
        };
        match decode(&frame) {
            Some(ProviderChunk::Error(label)) => assert_eq!(label, "provider_error"),
            other => panic!("expected error chunk, got {other:?}"),
        }
    }

    #[test]
    fn incomplete_frame_reports_the_truncation_reason() {
        let frame = SseFrame {
            event: Some("response.incomplete".to_string()),
            data: r#"{"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}"#
                .to_string(),
        };
        assert_eq!(
            decode(&frame),
            Some(ProviderChunk::StopReason(
                "max_output_tokens".to_string()
            ))
        );
        // When the details are absent, the reason degrades to the default
        // length-limited label — still a StopReason, never an error.
        let bare = SseFrame {
            event: Some("response.incomplete".to_string()),
            data: r#"{"type":"response.incomplete"}"#.to_string(),
        };
        assert_eq!(
            decode(&bare),
            Some(ProviderChunk::StopReason(
                "max_output_tokens".to_string()
            ))
        );
    }

    #[test]
    fn responses_url_appends_to_the_root() {
        assert_eq!(
            responses_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/responses"
        );
    }

    #[test]
    fn stream_body_preserves_optional_instructions() {
        let route = test_route();
        let none = ProviderRequest {
            messages: vec![],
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
        assert!(stream_body(&route, &none).get("instructions").is_none());
        assert!(stream_body(&route, &blank).get("instructions").is_none());
        assert_eq!(
            stream_body(&route, &with_system)["instructions"],
            "You are concise."
        );
        assert_eq!(stream_body(&route, &none)["model"], "test-model");
    }

    fn test_route() -> ResolvedModelRoute {
        ResolvedModelRoute {
            provider_id: "test-provider".to_string(),
            model_id: "test-model".to_string(),
            base_url: "https://example.test/v1".to_string(),
            protocol: crate::model_protocol_catalog::ModelProtocol::OpenAiResponses,
            api_key: "secret".to_string(),
            proxy: crate::services::provider_http::ProviderProxy::default(),
            max_tokens: None,
            temperature: None,
            top_p: None,
        }
    }

    /// The model's configured sampling defaults map onto Responses'
    /// top-level `temperature` / `top_p` keys; `None` never emits the key
    /// (§14.10 sampling-parameter wiring).
    #[test]
    fn model_sampling_overrides_the_request_body() {
        let mut route = test_route();
        let request = ProviderRequest {
            messages: vec![],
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
    fn stream_body_forwards_configured_max_output_tokens() {
        let mut route = test_route();
        let req = ProviderRequest {
            messages: vec![ProviderMessage::text("user", "hi")],
            system: None,
            mode: "agent".to_string(),
            tools: Vec::new(),
        };
        assert!(stream_body(&route, &req).get("max_output_tokens").is_none());
        route.max_tokens = Some(16384);
        assert_eq!(stream_body(&route, &req)["max_output_tokens"], 16384);
    }

    #[test]
    fn project_messages_emits_input_image_parts() {
        let mut message = ProviderMessage::text("user", "what is this");
        message.image_blocks = vec![ProviderImageBlock {
            media_type: "image/jpeg".to_string(),
            bytes: vec![0xFF, 0xD8, 0xFF, 0xE0],
        }];
        let projected = project_messages(&[message]);
        assert_eq!(projected[0]["role"], "user");
        let content = &projected[0]["content"];
        assert_eq!(content[0]["type"], "input_text");
        assert_eq!(content[0]["text"], "what is this");
        assert_eq!(content[1]["type"], "input_image");
        assert_eq!(
            content[1]["image_url"].as_str().unwrap(),
            "data:image/jpeg;base64,/9j/4A=="
        );
    }

    #[test]
    fn decode_frame_maps_reasoning_text_delta_to_thinking_delta() {
        let frame = SseFrame {
            event: Some("response.reasoning_text.delta".to_string()),
            data: r#"{"type":"response.reasoning_text.delta","delta":"step by step"}"#.to_string(),
        };
        let mut call_names = std::collections::HashMap::new();
        assert_eq!(
            decode_frame(&frame, &mut call_names),
            Some(ProviderChunk::ThinkingDelta("step by step".to_string()))
        );
    }

    #[test]
    fn project_messages_flattens_assistant_tool_calls_to_top_level_function_call_items() {
        use crate::services::provider_api::ProviderToolCall;

        let messages = vec![
            ProviderMessage::text("user", "inspect workspace"),
            ProviderMessage::assistant_with_tool_calls(
                "Checking...",
                vec![ProviderToolCall {
                    id: "call_abc".to_string(),
                    name: "workspace.inspect".to_string(),
                    arguments: r#"{}"#.to_string(),
                }],
            ),
            ProviderMessage::tool_result("call_abc", r#"{"ok":true}"#),
        ];
        let projected = project_messages(&messages);
        assert_eq!(projected.len(), 4);
        assert_eq!(projected[0]["role"], "user");
        assert_eq!(projected[1]["role"], "assistant");
        assert_eq!(projected[1]["content"], "Checking...");
        assert!(projected[1].get("tool_calls").is_none());
        assert_eq!(projected[2]["type"], "function_call");
        assert_eq!(projected[2]["call_id"], "call_abc");
        assert_eq!(projected[2]["name"], "workspace.inspect");
        assert_eq!(projected[2]["arguments"], r#"{}"#);
        assert_eq!(projected[3]["type"], "function_call_output");
        assert_eq!(projected[3]["call_id"], "call_abc");
        assert_eq!(projected[3]["output"], r#"{"ok":true}"#);
    }

