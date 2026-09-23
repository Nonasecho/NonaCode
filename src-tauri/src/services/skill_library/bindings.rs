//! Looks up active-pipeline Stage→Skill bindings so `delete_skill` can refuse
//! to remove a Skill still referenced by a running Stage. Mirrors the Mock
//! `bindingInspector.captureSkillBindings` path (see
//! `src/services/MockSkillLibraryService.ts`).

use anyhow::{Context, Result};
use serde_json::Value;

use crate::db::AppDatabase;
use crate::services::ledger::store::ACTIVE_PIPELINE_STATUSES;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StageSkillBindingReference {
    pub workspace_path: String,
    pub stage_id: String,
    pub stage_label: String,
}

impl std::fmt::Display for StageSkillBindingReference {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{} / {} ({})",
            self.workspace_path, self.stage_id, self.stage_label
        )
    }
}

/// Returns every Stage in an active pipeline (`created | dispatched | running`)
/// whose `skillIds` array contains `skill_id`. Pipelines whose
/// `stages_snapshot_json` cannot be parsed are logged and skipped — a corrupt
/// historical row must not block all future deletes.
pub fn find_active_skill_bindings(
    db: &AppDatabase,
    skill_id: &str,
) -> Result<Vec<StageSkillBindingReference>> {
    let mut bindings = Vec::new();

    db.with_chat_history_read(|conn| {
        let placeholders = std::iter::repeat("?")
            .take(ACTIVE_PIPELINE_STATUSES.len())
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "SELECT cwd, stages_snapshot_json FROM pipeline_ledger \
             WHERE pipeline_status IN ({placeholders})"
        );
        let mut statement = conn.prepare(&sql)?;
        let rows = statement.query_map(
            rusqlite::params_from_iter(ACTIVE_PIPELINE_STATUSES.iter()),
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                ))
            },
        )?;

        for row in rows {
            let (cwd, snapshot_json) = row?;
            let Some(json) = snapshot_json else {
                continue;
            };
            match extract_skill_bindings(&json, skill_id) {
                Ok(stage_refs) => {
                    for (stage_id, stage_label) in stage_refs {
                        bindings.push(StageSkillBindingReference {
                            workspace_path: cwd.clone(),
                            stage_id,
                            stage_label,
                        });
                    }
                }
                Err(error) => {
                    tracing::warn!(
                        target: "skill_library",
                        skill_id,
                        cwd = %cwd,
                        %error,
                        "skipping pipeline with corrupt stages_snapshot_json during skill binding check",
                    );
                }
            }
        }
        Ok(())
    })?;

    Ok(bindings)
}

/// Formats the Mock-parity error detail. Returns `None` when `bindings` is
/// empty so callers can `if let Some(detail) = ...` without an extra length
/// check.
pub fn format_skill_binding_error(bindings: &[StageSkillBindingReference]) -> Option<String> {
    if bindings.is_empty() {
        return None;
    }
    let rendered = bindings
        .iter()
        .map(|binding| binding.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Some(format!("Skill is bound to Stage records: {rendered}"))
}

/// Walks a `stages_snapshot_json` blob and returns `(stage_id, stage_label)`
/// for every stage whose `skillIds` array contains `skill_id`. Accepts either
/// the canonical shape `{ revision, stages: [...] }` or a bare `[...]` array
/// for robustness against historical drift.
fn extract_skill_bindings(json: &str, skill_id: &str) -> Result<Vec<(String, String)>> {
    let value: Value =
        serde_json::from_str(json).with_context(|| "parse stages_snapshot_json".to_owned())?;
    let stages = value
        .get("stages")
        .and_then(Value::as_array)
        .or_else(|| value.as_array())
        .ok_or_else(|| {
            anyhow::anyhow!("stages_snapshot_json has no `stages` array and is not a bare array")
        })?;

    let mut hits = Vec::new();
    for stage in stages {
        let Some(stage_id) = stage.get("id").and_then(Value::as_str) else {
            continue;
        };
        let stage_label = stage
            .get("label")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        let Some(skill_ids) = stage.get("skillIds").and_then(Value::as_array) else {
            continue;
        };
        if skill_ids
            .iter()
            .any(|entry| entry.as_str() == Some(skill_id))
        {
            hits.push((stage_id.to_owned(), stage_label));
        }
    }
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_handles_canonical_shape() {
        let json = r#"{"revision":3,"stages":[
            {"id":"design","label":"Design","skillIds":["alpha","beta"]},
            {"id":"review","label":"Review","skillIds":["gamma"]}
        ]}"#;
        let hits = extract_skill_bindings(json, "beta").unwrap();
        assert_eq!(hits, vec![("design".to_owned(), "Design".to_owned())]);
    }

    #[test]
    fn extract_handles_bare_array_shape() {
        let json = r#"[
            {"id":"design","label":"Design","skillIds":["alpha"]}
        ]"#;
        let hits = extract_skill_bindings(json, "alpha").unwrap();
        assert_eq!(hits, vec![("design".to_owned(), "Design".to_owned())]);
    }

    #[test]
    fn extract_returns_empty_when_no_stage_references_skill() {
        let json = r#"{"stages":[{"id":"design","label":"Design","skillIds":["other"]}]}"#;
        let hits = extract_skill_bindings(json, "alpha").unwrap();
        assert!(hits.is_empty());
    }

    #[test]
    fn extract_tolerates_missing_label() {
        let json = r#"{"stages":[{"id":"design","skillIds":["alpha"]}]}"#;
        let hits = extract_skill_bindings(json, "alpha").unwrap();
        assert_eq!(hits, vec![("design".to_owned(), String::new())]);
    }

    #[test]
    fn extract_skips_stages_without_skill_ids_array() {
        let json = r#"{"stages":[
            {"id":"orphan","label":"Orphan"},
            {"id":"design","label":"Design","skillIds":["alpha"]}
        ]}"#;
        let hits = extract_skill_bindings(json, "alpha").unwrap();
        assert_eq!(hits, vec![("design".to_owned(), "Design".to_owned())]);
    }

    #[test]
    fn extract_rejects_completely_invalid_json() {
        let json = "{not valid json";
        let err = extract_skill_bindings(json, "alpha").unwrap_err();
        assert!(
            err.to_string().contains("parse stages_snapshot_json"),
            "expected context-rich error: {err}"
        );
    }

    #[test]
    fn extract_rejects_non_array_blob() {
        let json = r#"{"revision":3}"#;
        let err = extract_skill_bindings(json, "alpha").unwrap_err();
        assert!(
            err.to_string().contains("stages_snapshot_json"),
            "expected descriptive error: {err}"
        );
    }

    #[test]
    fn format_returns_none_for_empty_bindings() {
        assert!(format_skill_binding_error(&[]).is_none());
    }

    #[test]
    fn format_renders_single_and_multiple_bindings() {
        let single = vec![StageSkillBindingReference {
            workspace_path: "/ws/alpha".to_owned(),
            stage_id: "design".to_owned(),
            stage_label: "Design".to_owned(),
        }];
        let rendered = format_skill_binding_error(&single).unwrap();
        assert!(
            rendered.starts_with("Skill is bound to Stage records: "),
            "prefix must match Mock parity: {rendered}"
        );
        assert_eq!(
            rendered,
            "Skill is bound to Stage records: /ws/alpha / design (Design)"
        );

        let multi = vec![
            StageSkillBindingReference {
                workspace_path: "/ws/alpha".to_owned(),
                stage_id: "design".to_owned(),
                stage_label: "Design".to_owned(),
            },
            StageSkillBindingReference {
                workspace_path: "/ws/beta".to_owned(),
                stage_id: "review".to_owned(),
                stage_label: "Review".to_owned(),
            },
        ];
        let rendered = format_skill_binding_error(&multi).unwrap();
        assert!(rendered.contains(", "));
        assert!(rendered.contains("/ws/alpha / design (Design)"));
        assert!(rendered.contains("/ws/beta / review (Review)"));
    }

    #[test]
    fn binding_display_uses_expected_separator_format() {
        let binding = StageSkillBindingReference {
            workspace_path: "/ws/x".to_owned(),
            stage_id: "stage-y".to_owned(),
            stage_label: "Label Z".to_owned(),
        };
        assert_eq!(binding.to_string(), "/ws/x / stage-y (Label Z)");
    }
}
