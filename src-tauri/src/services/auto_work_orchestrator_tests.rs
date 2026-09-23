//! Unit tests for `auto_work_orchestrator.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module //! and the `use super::*` in here resolves exactly as it did inline. //! //! The body is intentionally left at its original indentation: re-indenting a module body //! also re-indents the contents of any raw string literal in it, which silently changes //! fixture data (one transcript fixture lost its 12-space JSON indent that way).

    use super::*;
    use crate::services::auto_work_contract::{
        MutationKind, MutationLedgerEntry, RequestedAction, ToolPermission, ToolSafety,
    };

    #[derive(Default)]
    struct ScriptedRunner {
        outputs: Vec<PhaseResult>,
        seen: Vec<(Phase, OutputVisibility, PhaseInput, String)>,
    }

    impl ScriptedRunner {
        fn new(outputs: Vec<PhaseResult>) -> Self {
            Self {
                outputs,
                seen: Vec::new(),
            }
        }
    }

    impl PhaseRunner for ScriptedRunner {
        fn invoke(&mut self, spec: &PhaseCallSpec, input: PhaseInput) -> PhaseResult {
            self.seen.push((
                spec.phase,
                spec.visibility,
                input,
                spec.route.model_id.clone(),
            ));
            self.outputs.remove(0)
        }
    }

    fn mutation() -> MutationLedgerEntry {
        MutationLedgerEntry {
            id: "m1".into(),
            phase: Phase::Execute,
            tool_name: "filesystem.write".into(),
            relative_path: "src/lib.rs".into(),
            kind: MutationKind::Modify,
            before_digest: Some("a".into()),
            after_digest: Some("b".into()),
            timestamp: "now".into(),
        }
    }

    fn judge(route: &str) -> PhaseResult {
        PhaseResult::text(route)
    }

    fn write_request(action: RequestedAction) -> AutoWorkRequest {
        AutoWorkRequest {
            constraint: TaskConstraint {
                requested_action: action,
                review_policy: ReviewPolicy::Auto,
            },
            write_authorization: WriteAuthorization::ExplicitCommand,
            baseline_revision: 7,
            current_workspace_revision: 7,
            write_gate_approved: true,
        }
    }

    #[test]
    fn direct_and_plan_only_publish_only_public_text() {
        let routes = RoutePlan::single_model("one");
        let mut direct = ScriptedRunner::new(vec![
            judge("ROUTE: direct; REVIEW: none"),
            PhaseResult::text("answer"),
        ]);
        let direct_result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut direct);
        assert_eq!(direct_result.status, RunStatus::Completed);
        assert_eq!(direct_result.published_content.as_deref(), Some("answer"));
        assert_eq!(direct.seen[1].1, OutputVisibility::Public);

        let mut plan = ScriptedRunner::new(vec![PhaseResult::text("plan")]);
        let mut request = AutoWorkRequest::auto();
        request.constraint.requested_action = RequestedAction::Plan;
        let result = run_auto_work(request, &routes, &mut plan);
        assert_eq!(result.published_content.as_deref(), Some("plan"));
        assert_eq!(plan.seen[0].1, OutputVisibility::Public);
    }

    #[test]
    fn execute_direct_requires_review_before_single_publish() {
        let routes = RoutePlan::single_model("one");
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: standard"),
            PhaseResult {
                text: "candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(write_request(RequestedAction::Auto), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Completed);
        assert_eq!(result.published_content.as_deref(), Some("candidate"));
        assert_eq!(result.review_cycles, 1);
        assert_eq!(
            runner
                .seen
                .iter()
                .filter(|(phase, _, _, _)| *phase == Phase::Review)
                .count(),
            1
        );
    }

    #[test]
    fn plan_execute_keeps_plan_internal_and_repairs_after_fail() {
        let routes = RoutePlan::single_model("one").with_override(Phase::Review, "reviewer");
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: plan_execute; REVIEW: standard"),
            PhaseResult::text("internal plan"),
            PhaseResult {
                text: "bad candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- fix bug"),
            PhaseResult {
                text: "fixed candidate".into(),
                mutations: vec![mutation()],
                result_revision: 9,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(write_request(RequestedAction::Auto), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Completed);
        assert_eq!(result.published_content.as_deref(), Some("fixed candidate"));
        assert_eq!(result.review_cycles, 2);
        assert_eq!(runner.seen[1].1, OutputVisibility::Internal);
        assert_eq!(runner.seen[3].3, "reviewer");
    }

    #[test]
    fn denied_write_gate_stops_without_execute_or_mutation() {
        let routes = RoutePlan::single_model("one");
        let mut runner =
            ScriptedRunner::new(vec![judge("ROUTE: execute_direct; REVIEW: standard")]);
        let mut request = AutoWorkRequest::auto();
        request.write_gate_approved = false;
        let result = run_auto_work(request, &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Stopped);
        assert_eq!(runner.seen.len(), 1);
    }

    #[test]
    fn review_third_failure_discards_candidate() {
        let routes = RoutePlan::single_model("one");
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: standard"),
            PhaseResult {
                text: "candidate 1".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- one"),
            PhaseResult {
                text: "candidate 2".into(),
                mutations: vec![mutation()],
                result_revision: 9,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- two"),
            PhaseResult {
                text: "candidate 3".into(),
                mutations: vec![mutation()],
                result_revision: 10,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: FAIL\n- three"),
        ]);
        let result = run_auto_work(write_request(RequestedAction::Auto), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
        assert!(result.published_content.is_none());
        assert_eq!(result.review_cycles, 3);
    }

    #[test]
    fn workspace_drift_conflicts_after_review_pass() {
        let routes = RoutePlan::single_model("one");
        let mut request = write_request(RequestedAction::Auto);
        request.current_workspace_revision = 8;
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: standard"),
            PhaseResult {
                text: "candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(request, &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Conflict);
        assert!(result.published_content.is_none());
    }

    #[test]
    fn malformed_auto_judge_falls_back_to_public_plan() {
        let routes = RoutePlan::single_model("one");
        let mut runner =
            ScriptedRunner::new(vec![judge("not a route"), PhaseResult::text("safe plan")]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.work_path, Some(WorkPath::PlanOnly));
        assert_eq!(result.decision_source, Some(DecisionSource::Fallback));
        assert_eq!(result.published_content.as_deref(), Some("safe plan"));
    }

    #[test]
    fn read_phase_rejects_mutating_catalog_before_runner_call() {
        let policy = PhaseToolPolicy {
            tools: vec![CatalogTool::test(
                "filesystem.write",
                ToolSafety::Mutating,
                ToolPermission::AllowAlways,
            )],
            execution_allowlist: HashSet::from(["filesystem.write".into()]),
        };
        let routes = RoutePlan::single_model("one").with_tools(Phase::Direct, policy);
        let mut runner = ScriptedRunner::new(vec![judge("ROUTE: direct; REVIEW: none")]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
        assert_eq!(runner.seen.len(), 1);
    }

    #[test]
    fn strict_review_policy_upgrades_judge_depth() {
        let routes = RoutePlan::single_model("one");
        let mut request = write_request(RequestedAction::Auto);
        request.constraint.review_policy = ReviewPolicy::Strict;
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: execute_direct; REVIEW: light"),
            PhaseResult {
                text: "candidate".into(),
                mutations: vec![mutation()],
                result_revision: 8,
                changed_paths: vec!["src/lib.rs".into()],
                ..PhaseResult::text("")
            },
            PhaseResult::text("REVIEW: PASS"),
        ]);
        let result = run_auto_work(request, &routes, &mut runner);
        assert_eq!(result.review_depth, ReviewDepth::Strict);
    }

    #[test]
    fn executor_gate_rejects_unknown_tool_before_execution() {
        let policy = PhaseToolPolicy {
            tools: vec![CatalogTool::test(
                "filesystem.read",
                ToolSafety::ReadOnly,
                ToolPermission::AllowAlways,
            )],
            execution_allowlist: HashSet::from(["filesystem.read".into()]),
        };
        let routes = RoutePlan::single_model("one").with_tools(Phase::Direct, policy);
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: direct; REVIEW: none"),
            PhaseResult {
                tool_calls: vec!["terminal.exec".into()],
                ..PhaseResult::text("ignored")
            },
        ]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
        assert!(result
            .warning
            .as_deref()
            .unwrap_or_default()
            .contains("tool call rejected"));
        assert_eq!(
            result.phase_log.last().map(|entry| entry.status.as_str()),
            Some("tool-rejected")
        );
    }

    #[test]
    fn executor_gate_rejects_ask_without_approval() {
        let policy = PhaseToolPolicy {
            tools: vec![CatalogTool::test(
                "workspace.inspect",
                ToolSafety::ReadOnly,
                ToolPermission::Ask,
            )],
            execution_allowlist: HashSet::from(["workspace.inspect".into()]),
        };
        let routes = RoutePlan::single_model("one").with_tools(Phase::Direct, policy);
        let mut runner = ScriptedRunner::new(vec![
            judge("ROUTE: direct; REVIEW: none"),
            PhaseResult {
                tool_calls: vec!["workspace.inspect".into()],
                ..PhaseResult::text("ignored")
            },
        ]);
        let result = run_auto_work(AutoWorkRequest::auto(), &routes, &mut runner);
        assert_eq!(result.status, RunStatus::Failed);
    }
