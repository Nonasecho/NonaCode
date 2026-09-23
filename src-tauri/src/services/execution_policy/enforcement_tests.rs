//! Unit tests for `enforcement.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

    use super::{
        evaluate_file_write, evaluate_network, evaluate_process, PolicyDecision, PolicyRuling,
    };
    use crate::services::execution_policy::{
        ExecutionApplyPolicyDto, ExecutionIsolationModeDto, StageExecutionPolicyPreferenceDto,
    };

    fn make_preference(
        mode: ExecutionIsolationModeDto,
        apply_policy: ExecutionApplyPolicyDto,
        allowed_output_paths: &[&str],
    ) -> StageExecutionPolicyPreferenceDto {
        StageExecutionPolicyPreferenceDto {
            stage_id: "coding".to_owned(),
            mode,
            apply_policy,
            allowed_output_paths: allowed_output_paths
                .iter()
                .map(|path| (*path).to_owned())
                .collect(),
        }
    }

    fn assert_decision(ruling: PolicyRuling, expected: PolicyDecision) {
        assert_eq!(ruling.decision, expected);
        assert!(!ruling.reason.is_empty(), "reason is a code-owned constant");
    }

    #[test]
    fn readonly_denies_file_write() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(
            evaluate_file_write(&preference, "src/main.rs"),
            PolicyDecision::Deny,
        );
        // Mode is checked first: a malformed readonly preference with paths
        // still denies.
        let malformed = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &["src/**"],
        );
        assert_decision(
            evaluate_file_write(&malformed, "src/main.rs"),
            PolicyDecision::Deny,
        );
    }

    #[test]
    fn worktree_allows_matching_path() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**", "tests/**"],
        );
        assert_decision(
            evaluate_file_write(&preference, "src/main.rs"),
            PolicyDecision::Allow,
        );
        assert_decision(
            evaluate_file_write(&preference, "src/deep/nested/file.rs"),
            PolicyDecision::Allow,
        );
        assert_decision(
            evaluate_file_write(&preference, "tests/unit/a.spec.ts"),
            PolicyDecision::Allow,
        );

        // Exact (non-glob) entries match only the exact path.
        let exact = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Auto,
            &["docs/readme.md"],
        );
        assert_decision(
            evaluate_file_write(&exact, "docs/readme.md"),
            PolicyDecision::Allow,
        );
        assert_decision(
            evaluate_file_write(&exact, "docs/other.md"),
            PolicyDecision::Deny,
        );
    }

    #[test]
    fn worktree_denies_non_matching_path() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**", "tests/**"],
        );
        assert_decision(
            evaluate_file_write(&preference, "docs/readme.md"),
            PolicyDecision::Deny,
        );
        // A shared textual prefix is not a segment prefix.
        assert_decision(
            evaluate_file_write(&preference, "srca/main.rs"),
            PolicyDecision::Deny,
        );
        // The prefix directory itself is not matched by `<prefix>/**`.
        assert_decision(
            evaluate_file_write(&preference, "src"),
            PolicyDecision::Deny,
        );
        // No allowed paths at all (worktree/none): everything is denied.
        let none = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(
            evaluate_file_write(&none, "src/main.rs"),
            PolicyDecision::Deny,
        );
    }

    #[test]
    fn process_is_always_denied() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**"],
        );
        assert_decision(evaluate_process(&preference), PolicyDecision::Deny);
        let readonly = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(evaluate_process(&readonly), PolicyDecision::Deny);
    }

    #[test]
    fn network_is_always_denied() {
        let preference = make_preference(
            ExecutionIsolationModeDto::Worktree,
            ExecutionApplyPolicyDto::Explicit,
            &["src/**"],
        );
        assert_decision(evaluate_network(&preference), PolicyDecision::Deny);
        let readonly = make_preference(
            ExecutionIsolationModeDto::Readonly,
            ExecutionApplyPolicyDto::None,
            &[],
        );
        assert_decision(evaluate_network(&readonly), PolicyDecision::Deny);
    }
