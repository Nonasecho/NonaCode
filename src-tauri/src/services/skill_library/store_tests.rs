//! Unit tests for `SkillLibraryStore`, split out of `store.rs` when that file passed
//! 4 400 lines (#11). Declared from `store.rs` via `#[path]`, so `super` is still the
//! `store` module and the `use super::*` in here resolves exactly as it did inline.

use std::{collections::HashSet, fs, path::PathBuf};

use anyhow::Result;
use tempfile::TempDir;

use super::{
    normalize_name, parse_manifest, validate_skill_id, SkillLibraryCreateInput,
    SkillLibraryDeleteInput, SkillLibraryEnablementInput, SkillLibraryItem,
    SkillLibraryPackageInput, SkillLibrarySnapshot, SkillLibraryStore,
    SkillLibraryValidationInput, MAX_MANIFEST_BYTES, MAX_SKILLS,
};
use crate::{db::AppDatabase, services::error::ServiceError};

const BASE_MANIFEST: &str =
    "---\nname: Base Skill\ndescription: Provides shared context.\nenabled-by-default: true\n---\n";

/// Persisted row projection: (skill_id, revision, fingerprint, enabled, source, installed_at, updated_at).
type EntryRow = (String, i64, String, i64, String, String, String);

#[test]
fn loads_valid_entries_and_isolates_broken_manifests() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill(
        "base-skill",
        "---\nname: Base Skill\ndescription: Provides shared context.\ntags: [base, local]\nenabled-by-default: true\n---\n# Base\n",
    )?;
    fixture.write_skill(
        "dependent-skill",
        "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies:\n  - base-skill\n---\n# Dependent\n",
    )?;
    fixture.write_skill("broken-skill", "# missing frontmatter")?;

    let snapshot = fixture.load()?;
    assert_eq!(snapshot.catalog_revision, 2);
    assert_eq!(snapshot.skills.len(), 3);
    assert_eq!(snapshot.capabilities.adapter, "tauri");
    assert_eq!(snapshot.capabilities.persistence, "config");
    assert_eq!(snapshot.capabilities.preview, "filesystem");
    assert_eq!(snapshot.capabilities.import, "filesystem");
    assert_eq!(
        snapshot.capabilities.filesystem_access,
        "app-owned-read-write"
    );
    assert_eq!(
        snapshot
            .skills
            .iter()
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>(),
        ["base-skill", "broken-skill", "dependent-skill"]
    );

    let base = skill(&snapshot, "base-skill");
    assert!(base.enabled);
    assert_eq!(base.health, "ready");
    assert_eq!(base.name, "Base Skill");
    assert_eq!(base.tags, ["base", "local"]);
    assert_eq!(base.version, "1.0.0");

    let dependent = skill(&snapshot, "dependent-skill");
    assert!(!dependent.enabled);
    assert_eq!(dependent.health, "ready");
    assert!(dependent.health_detail.is_none());

    let broken = skill(&snapshot, "broken-skill");
    assert_eq!(broken.health, "invalid");
    assert!(!broken.enabled);
    assert_eq!(
        broken.health_detail.as_deref(),
        Some("Skill manifest is invalid or unavailable.")
    );
    Ok(())
}

#[test]
fn empty_catalog_keeps_the_seeded_revision_and_creates_the_root() -> Result<()> {
    let fixture = Fixture::new()?;
    let snapshot = fixture.load()?;
    assert_eq!(snapshot.catalog_revision, 1);
    assert!(snapshot.skills.is_empty());
    assert!(fixture.skills_dir().is_dir());
    Ok(())
}

#[test]
fn skips_entries_the_domain_identifier_grammar_rejects() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("valid-skill", BASE_MANIFEST)?;
    for rejected in [
        "Base-Skill",
        "-leading",
        "trailing-",
        "double--dash",
        "space skill",
        "UPPER",
        ".dotfile",
    ] {
        fixture.write_skill(rejected, BASE_MANIFEST)?;
    }

    let snapshot = fixture.load()?;
    assert_eq!(
        snapshot
            .skills
            .iter()
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>(),
        ["valid-skill"]
    );
    Ok(())
}

#[test]
fn identifier_grammar_matches_the_domain_regex() {
    for accepted in ["a", "base-skill", "a.b_c:d-e", "skill1", "1skill"] {
        assert!(
            validate_skill_id(accepted).is_ok(),
            "expected {accepted} to be accepted"
        );
    }
    for rejected in [
        "",
        "-a",
        "a-",
        "a--b",
        "a..b",
        "A",
        "a b",
        "a/b",
        "a\\b",
        "..",
        &"a".repeat(97),
    ] {
        assert!(
            validate_skill_id(rejected).is_err(),
            "expected {rejected} to be rejected"
        );
    }
}

#[test]
fn isolates_oversized_non_utf8_and_non_file_manifests() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("good-skill", BASE_MANIFEST)?;
    fixture.write_skill(
        "oversized-skill",
        &format!("---\nname: Big\ndescription: {}\n---\n", "x".repeat(30_000)),
    )?;
    let invalid_utf8 = fixture.skills_dir().join("binary-skill");
    fs::create_dir_all(&invalid_utf8)?;
    fs::write(
        invalid_utf8.join("SKILL.md"),
        [0x2d, 0x2d, 0x2d, 0x0a, 0xff, 0xfe],
    )?;
    let directory_manifest = fixture.skills_dir().join("directory-skill");
    fs::create_dir_all(directory_manifest.join("SKILL.md"))?;
    fs::write(fixture.skills_dir().join("loose-file"), BASE_MANIFEST)?;

    let snapshot = fixture.load()?;
    assert_eq!(
        snapshot
            .skills
            .iter()
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>(),
        [
            "binary-skill",
            "directory-skill",
            "good-skill",
            "oversized-skill"
        ]
    );
    for broken in ["binary-skill", "directory-skill", "oversized-skill"] {
        let item = skill(&snapshot, broken);
        assert_eq!(item.health, "invalid");
        assert!(!item.enabled);
    }
    assert_eq!(skill(&snapshot, "good-skill").health, "ready");
    assert!(
        fs::metadata(fixture.skills_dir().join("oversized-skill/SKILL.md"))?.len()
            > MAX_MANIFEST_BYTES
    );
    Ok(())
}

#[test]
fn rejects_linked_directories_and_manifests_without_following_them() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("good-skill", BASE_MANIFEST)?;
    let outside = fixture.root.path().join("outside");
    fs::create_dir_all(&outside)?;
    fs::write(outside.join("SKILL.md"), BASE_MANIFEST)?;

    if !link_directory(&outside, &fixture.skills_dir().join("linked-skill")) {
        eprintln!("skipping link rejection: creating links is not permitted here");
        return Ok(());
    }
    let linked_manifest = fixture.skills_dir().join("linked-manifest");
    fs::create_dir_all(&linked_manifest)?;
    assert!(link_file(
        &outside.join("SKILL.md"),
        &linked_manifest.join("SKILL.md")
    ));

    let snapshot = fixture.load()?;
    assert!(!snapshot.skills.iter().any(|item| item.id == "linked-skill"));
    let linked = skill(&snapshot, "linked-manifest");
    assert_eq!(linked.health, "invalid");
    assert!(!linked.enabled);
    assert_eq!(skill(&snapshot, "good-skill").health, "ready");
    Ok(())
}

#[test]
fn bounds_the_catalog_to_the_first_hundred_entries_in_name_order() -> Result<()> {
    let fixture = Fixture::new()?;
    for index in 0..(MAX_SKILLS + 10) {
        fixture.write_skill(
            &format!("skill-{index:03}"),
            &format!("---\nname: Skill {index:03}\ndescription: Bounded entry.\n---\n"),
        )?;
    }
    let snapshot = fixture.load()?;
    assert_eq!(snapshot.skills.len(), MAX_SKILLS);
    assert_eq!(snapshot.skills[0].id, "skill-000");
    assert_eq!(snapshot.skills[MAX_SKILLS - 1].id, "skill-099");
    assert_eq!(
        snapshot.skills[MAX_SKILLS - 1].sort_order,
        MAX_SKILLS as i64
    );
    Ok(())
}

#[test]
fn projects_duplicate_names_with_a_safe_unique_display_name() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill(
        "alpha-skill",
        "---\nname: Shared Name\ndescription: First entry.\n---\n",
    )?;
    fixture.write_skill(
        "beta-skill",
        "---\nname: shared name\ndescription: Second entry.\n---\n",
    )?;
    let long_name = "N".repeat(120);
    fixture.write_skill(
        "gamma-skill",
        &format!("---\nname: {long_name}\ndescription: Third entry.\n---\n"),
    )?;
    fixture.write_skill(
        "delta-skill",
        &format!("---\nname: {long_name}\ndescription: Fourth entry.\n---\n"),
    )?;

    let snapshot = fixture.load()?;
    let alpha = skill(&snapshot, "alpha-skill");
    let beta = skill(&snapshot, "beta-skill");
    assert_eq!(alpha.name, "Shared Name");
    assert_eq!(alpha.health, "ready");
    assert_eq!(beta.name, "shared name (beta-skill)");
    assert_eq!(beta.health, "invalid");
    assert_eq!(
        beta.health_detail.as_deref(),
        Some("Skill name conflicts with another catalog entry.")
    );
    assert_eq!(beta.description, "Second entry.");
    let delta = skill(&snapshot, "delta-skill");
    assert_eq!(delta.name, long_name);
    assert_eq!(delta.health, "ready");
    let gamma = skill(&snapshot, "gamma-skill");
    assert!(gamma.name.ends_with(" (gamma-skill)"));
    assert!(gamma.name.encode_utf16().count() <= 120);
    assert_eq!(gamma.health, "invalid");
    assert_eq!(
        gamma.health_detail.as_deref(),
        Some("Skill name conflicts with another catalog entry.")
    );
    Ok(())
}

#[test]
fn reports_missing_invalid_disabled_and_cyclic_dependencies() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill(
        "missing-dependent",
        "---\nname: Missing Dependent\ndescription: Needs an absent Skill.\ndependencies: [absent-skill]\n---\n",
    )?;
    fixture.write_skill("broken-base", "not a manifest")?;
    fixture.write_skill(
        "invalid-dependent",
        "---\nname: Invalid Dependent\ndescription: Needs a broken Skill.\ndependencies: [broken-base]\n---\n",
    )?;
    fixture.write_skill(
        "quiet-base",
        BASE_MANIFEST
            .replace("enabled-by-default: true\n", "")
            .as_str(),
    )?;
    fixture.write_skill(
        "disabled-dependent",
        "---\nname: Disabled Dependent\ndescription: Needs a disabled Skill.\ndependencies: [quiet-base]\n---\n",
    )?;
    fixture.write_skill(
        "cycle-one",
        "---\nname: Cycle One\ndescription: Cycles into two.\ndependencies: [cycle-two]\n---\n",
    )?;
    fixture.write_skill(
        "cycle-two",
        "---\nname: Cycle Two\ndescription: Cycles into one.\ndependencies: [cycle-one]\n---\n",
    )?;

    let snapshot = fixture.load()?;
    let missing = skill(&snapshot, "missing-dependent");
    assert_eq!(missing.health, "needs-attention");
    assert_eq!(
        missing.health_detail.as_deref(),
        Some("Required Skill `absent-skill` is missing.")
    );
    assert_eq!(
        skill(&snapshot, "invalid-dependent")
            .health_detail
            .as_deref(),
        Some("Required Skill `broken-base` is invalid.")
    );
    assert_eq!(
        skill(&snapshot, "disabled-dependent")
            .health_detail
            .as_deref(),
        Some("Required Skill `quiet-base` is disabled.")
    );
    for member in ["cycle-one", "cycle-two"] {
        let item = skill(&snapshot, member);
        assert_eq!(item.health, "invalid");
        assert!(!item.enabled);
        assert_eq!(
            item.health_detail.as_deref(),
            Some("Skill dependency cycle detected.")
        );
    }
    Ok(())
}

#[test]
fn enforces_dependency_guards_on_enable_and_disable() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("base-skill", BASE_MANIFEST)?;
    fixture.write_skill(
        "dependent-skill",
        "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies: [base-skill]\n---\n",
    )?;
    fixture.write_skill(
        "orphan-skill",
        "---\nname: Orphan Skill\ndescription: Needs an absent Skill.\ndependencies: [absent-skill]\n---\n",
    )?;

    let first = fixture.load()?;
    let orphan = skill(&first, "orphan-skill");
    assert_validation(
        fixture
            .enable(&orphan.id, orphan.revision)
            .expect_err("missing dependency must block enable"),
        "dependency",
    );

    let dependent = skill(&first, "dependent-skill");
    let enabled = fixture.enable(&dependent.id, dependent.revision)?;
    assert_eq!(enabled.action, "enable");
    assert!(enabled.skill.enabled);
    assert_eq!(enabled.skill.revision, dependent.revision + 1);
    assert_eq!(enabled.catalog_revision, first.catalog_revision);
    assert_enablement_metadata_stable(dependent, &enabled.skill);

    let base = skill(&fixture.load()?, "base-skill").clone();
    assert_validation(
        fixture
            .disable(&base.id, base.revision)
            .expect_err("enabled dependent must block disable"),
        "dependency",
    );

    let after = fixture.load()?;
    let dependent_now = skill(&after, "dependent-skill").clone();
    let disabled = fixture.disable(&dependent_now.id, dependent_now.revision)?;
    assert!(!disabled.skill.enabled);
    assert_enablement_metadata_stable(&dependent_now, &disabled.skill);
    let base_now = skill(&fixture.load()?, "base-skill").clone();
    assert!(fixture.disable(&base_now.id, base_now.revision).is_ok());
    Ok(())
}

#[test]
fn rejects_stale_revisions_unknown_ids_and_invalid_targets() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("base-skill", BASE_MANIFEST)?;
    fixture.write_skill("broken-skill", "not a manifest")?;
    let snapshot = fixture.load()?;
    let base = skill(&snapshot, "base-skill");

    assert_validation(
        fixture
            .disable(&base.id, base.revision + 5)
            .expect_err("stale revision must fail"),
        "expectedSkillRevision",
    );
    assert_not_found(
        fixture
            .enable("absent-skill", 1)
            .expect_err("unknown Skill must fail"),
        "skill",
    );
    assert_validation(
        fixture
            .enable("Bad Id", 1)
            .expect_err("invalid identifier must fail"),
        "skillId",
    );
    let broken = skill(&snapshot, "broken-skill");
    assert_validation(
        fixture
            .enable(&broken.id, broken.revision)
            .expect_err("invalid Skill cannot be enabled"),
        "action",
    );
    assert_validation(
        fixture
            .disable(&base.id, base.revision)
            .and_then(|_| fixture.disable(&base.id, base.revision + 1))
            .expect_err("repeating a state must fail"),
        "action",
    );
    Ok(())
}

#[test]
fn reconciles_membership_content_and_holds_no_op_state_stable() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill(
        "alpha-skill",
        "---\nname: Alpha Skill\ndescription: Alpha description.\n---\n",
    )?;
    fixture.write_skill(
        "beta-skill",
        "---\nname: Beta Skill\ndescription: Beta description.\n---\n",
    )?;
    let first = fixture.load()?;
    assert_eq!(first.catalog_revision, 2);

    let stable = fixture.load()?;
    assert_eq!(first, stable);
    assert_eq!(fixture.entry_rows()?, fixture.entry_rows()?);
    let rows_before = fixture.entry_rows()?;

    fixture.write_skill(
        "alpha-skill",
        "---\nname: Alpha Skill\ndescription: Alpha updated.\n---\n",
    )?;
    let changed = fixture.load()?;
    assert_eq!(changed.catalog_revision, first.catalog_revision);
    assert_eq!(
        skill(&changed, "alpha-skill").revision,
        skill(&first, "alpha-skill").revision + 1
    );
    assert_eq!(
        skill(&changed, "beta-skill").revision,
        skill(&first, "beta-skill").revision
    );
    assert_ne!(fixture.entry_rows()?, rows_before);

    fs::remove_dir_all(fixture.skills_dir().join("beta-skill"))?;
    let removed = fixture.load()?;
    assert_eq!(removed.catalog_revision, first.catalog_revision + 1);
    assert_eq!(removed.skills.len(), 1);

    fixture.write_skill(
        "beta-skill",
        "---\nname: Beta Skill\ndescription: Beta description.\n---\n",
    )?;
    let returned = fixture.load()?;
    assert_eq!(returned.catalog_revision, removed.catalog_revision + 1);
    assert_eq!(skill(&returned, "beta-skill").revision, 1);
    Ok(())
}

#[test]
fn persists_enablement_across_store_and_database_reopen() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("base-skill", BASE_MANIFEST)?;
    fixture.write_skill(
        "dependent-skill",
        "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies: [base-skill]\n---\n",
    )?;
    let first = fixture.load()?;
    let dependent = skill(&first, "dependent-skill");
    fixture.enable(&dependent.id, dependent.revision)?;

    let Fixture {
        root: _root,
        data_dir,
        db,
        store,
    } = fixture;
    drop((db, store));
    let db = AppDatabase::open_at(data_dir.clone())?;
    let store = SkillLibraryStore::new(&data_dir);
    store.initialize()?;
    let reopened = store.load(&db)?;
    assert_contract_valid(&reopened);
    assert!(skill(&reopened, "dependent-skill").enabled);
    assert!(skill(&reopened, "base-skill").enabled);
    assert_eq!(
        skill(&reopened, "dependent-skill").revision,
        dependent.revision + 1
    );
    Ok(())
}

#[test]
fn forces_a_broken_dependency_to_disable_its_dependent_on_reload() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("base-skill", BASE_MANIFEST)?;
    fixture.write_skill(
        "dependent-skill",
        "---\nname: Dependent Skill\ndescription: Uses shared context.\ndependencies: [base-skill]\n---\n",
    )?;
    let first = fixture.load()?;
    let dependent = skill(&first, "dependent-skill");
    fixture.enable(&dependent.id, dependent.revision)?;

    fixture.write_skill("base-skill", "no longer a manifest")?;
    let broken = fixture.load()?;
    let dependent_now = skill(&broken, "dependent-skill");
    assert!(!dependent_now.enabled);
    assert_eq!(dependent_now.health, "needs-attention");
    assert_eq!(skill(&broken, "base-skill").health, "invalid");

    let reloaded = fixture.load()?;
    assert_eq!(
        skill(&reloaded, "dependent-skill").revision,
        dependent_now.revision
    );
    Ok(())
}

#[test]
fn accepts_only_the_documented_manifest_subset() {
    assert!(parse_manifest("---\nname: A\ndescription: B\n---\n").is_some());
    assert!(parse_manifest("---\nname: 'A'\ndescription: \"B\"\n---\n").is_some());
    assert!(parse_manifest("---\nname: A\ndescription: B\ntags: [x, y]\n---\n").is_some());
    assert!(
        parse_manifest("---\nname: A\ndescription: B\ntags:\n  - x\n  - y\n---\n").is_some()
    );
    assert!(parse_manifest("---\nname: A\ndescription: B\nunknown: value\n---\n").is_some());
    assert!(
        parse_manifest("---\nname: A\ndescription: B\nunknown:\n  - value\n---\n").is_some()
    );
    assert!(parse_manifest("---\r\nname: A\r\ndescription: B\r\n---\r\n").is_some());

    for rejected in [
        "name: A\ndescription: B\n",
        "---\nname: A\ndescription: B\n",
        "---\n---\n",
        "---\nname: A\n---\n",
        "---\ndescription: B\n---\n",
        "---\nname:\n  first: A\ndescription: B\n---\n",
        "---\nname: |\n  A\ndescription: B\n---\n",
        "---\nname: >\ndescription: B\n---\n",
        "---\nname: A\nname: C\ndescription: B\n---\n",
        "---\nname: A\ndescription: B\nenabled-by-default: yes\n---\n",
        "---\nname: A\ndescription: B\ndependencies: [Bad-ID]\n---\n",
        "---\nname: A\ndescription: B\ndependencies: [a, a]\n---\n",
        "---\nname: A\ndescription: B\ntags: [x, X]\n---\n",
        "---\n- orphan\nname: A\ndescription: B\n---\n",
    ] {
        assert!(
            parse_manifest(rejected).is_none(),
            "expected the parser to reject: {rejected:?}"
        );
    }

    let manifest = parse_manifest("---\nname: A\ndescription: B\n---\n")
        .expect("minimal manifest should parse");
    assert_eq!(manifest.version, "1.0.0");
    assert_eq!(manifest.tags, ["local"]);
    assert!(manifest.dependencies.is_empty());
    assert!(!manifest.enabled_by_default);
}

#[test]
fn keeps_private_filesystem_details_out_of_the_snapshot() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("broken-skill", "\u{feff}not a manifest at all")?;
    fixture.write_skill(
        "missing-dependent",
        "---\nname: Missing Dependent\ndescription: Needs an absent Skill.\ndependencies: [absent-skill]\n---\n",
    )?;
    let snapshot = fixture.load()?;
    let serialized = serde_json::to_string(&snapshot)?;
    let root = fixture.root.path().to_string_lossy().replace('\\', "/");
    assert!(!serialized.replace('\\', "/").contains(root.as_str()));
    assert!(!serialized.contains("SKILL.md"));
    assert!(!serialized.contains("not a manifest"));
    assert!(!serialized.contains("skills/"));
    Ok(())
}

struct Fixture {
    root: TempDir,
    data_dir: PathBuf,
    db: AppDatabase,
    store: SkillLibraryStore,
}

impl Fixture {
    fn new() -> Result<Self> {
        let root = tempfile::tempdir()?;
        let data_dir = root.path().join("data");
        let db = AppDatabase::open_at(data_dir.clone())?;
        let store = SkillLibraryStore::new(&data_dir);
        store.initialize()?;
        Ok(Self {
            root,
            data_dir,
            db,
            store,
        })
    }

    fn skills_dir(&self) -> PathBuf {
        self.data_dir.join("skills")
    }

    fn packages_dir(&self) -> PathBuf {
        self.data_dir.join("skill-packages")
    }

    fn write_skill(&self, id: &str, content: &str) -> Result<()> {
        let directory = self.skills_dir().join(id);
        fs::create_dir_all(&directory)?;
        fs::write(directory.join("SKILL.md"), content)?;
        Ok(())
    }

    fn load(&self) -> Result<SkillLibrarySnapshot> {
        let snapshot = self.store.load(&self.db)?;
        assert_contract_valid(&snapshot);
        Ok(snapshot)
    }

    fn enable(&self, id: &str, revision: i64) -> Result<super::SkillLibraryEnablementResult> {
        self.set_enablement("enable", id, revision)
    }

    fn disable(&self, id: &str, revision: i64) -> Result<super::SkillLibraryEnablementResult> {
        self.set_enablement("disable", id, revision)
    }

    fn set_enablement(
        &self,
        action: &str,
        id: &str,
        revision: i64,
    ) -> Result<super::SkillLibraryEnablementResult> {
        self.store.set_enablement(
            &self.db,
            SkillLibraryEnablementInput {
                action: action.to_owned(),
                skill_id: id.to_owned(),
                expected_skill_revision: revision,
            },
        )
    }

    fn load_preview(&self, id: &str, revision: i64) -> Result<super::SkillLibraryPreview> {
        self.store.load_preview(
            &self.db,
            super::SkillLibraryPreviewInput {
                skill_id: id.to_owned(),
                expected_skill_revision: revision,
            },
        )
    }

    fn import_skill(
        &self,
        source_path: &str,
        catalog_revision: i64,
    ) -> Result<super::SkillLibraryImportResult> {
        self.store.import_skill(
            &self.db,
            super::SkillLibraryImportInput {
                action: "import".to_owned(),
                expected_catalog_revision: catalog_revision,
                source_path: source_path.to_owned(),
            },
        )
    }

    fn create_skill(
        &self,
        catalog_revision: i64,
        id: &str,
        name: &str,
        description: &str,
        markdown: &str,
    ) -> Result<super::SkillLibraryCreateResult> {
        self.store.create_skill(
            &self.db,
            SkillLibraryCreateInput {
                action: "create".to_owned(),
                expected_catalog_revision: catalog_revision,
                id: id.to_owned(),
                name: name.to_owned(),
                description: description.to_owned(),
                version: "1.0.0".to_owned(),
                tags: vec!["local".to_owned()],
                markdown: markdown.to_owned(),
            },
        )
    }

    fn validate_skill(
        &self,
        id: &str,
        revision: i64,
    ) -> Result<super::SkillLibraryValidationResult> {
        self.store.validate_skill(
            &self.db,
            SkillLibraryValidationInput {
                action: "validate".to_owned(),
                skill_id: id.to_owned(),
                expected_skill_revision: revision,
            },
        )
    }

    fn package_skill(&self, id: &str, revision: i64) -> Result<super::SkillPackageArtifact> {
        self.store.package_skill(
            &self.db,
            SkillLibraryPackageInput {
                action: "package".to_owned(),
                skill_id: id.to_owned(),
                expected_skill_revision: revision,
                expected_preview_revision: revision,
            },
        )
    }

    fn delete_skill(
        &self,
        id: &str,
        catalog_revision: i64,
        skill_revision: i64,
    ) -> Result<super::SkillLibraryDeleteResult> {
        self.store.delete_skill(
            &self.db,
            SkillLibraryDeleteInput {
                action: "delete".to_owned(),
                skill_id: id.to_owned(),
                expected_catalog_revision: catalog_revision,
                expected_skill_revision: skill_revision,
            },
        )
    }

    /// Inserts a `pipeline_ledger` row directly so tests can exercise the
    /// active-pipeline Stage→Skill binding check without going through
    /// the full PipelineLedger write path.
    fn seed_pipeline_ledger_row(
        &self,
        pipeline_id: &str,
        cwd: &str,
        status: &str,
        stages_snapshot_json: Option<&str>,
    ) -> Result<()> {
        self.db.with_chat_history_mut(|connection| {
            connection.execute(
                "INSERT INTO pipeline_ledger \
                 (pipeline_id, cwd, task_summary, pipeline_status, stages_snapshot_json, \
                  created_at, finished_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
                rusqlite::params![
                    pipeline_id,
                    cwd,
                    "test pipeline",
                    status,
                    stages_snapshot_json,
                    "2026-08-03T00:00:00Z",
                ],
            )?;
            Ok(())
        })
    }

    fn validation_state(
        &self,
        id: &str,
    ) -> Result<(Option<String>, Option<String>, Option<String>)> {
        self.db.with_config(|connection| {
            connection
                .query_row(
                    "SELECT validation_fingerprint, validation_status, validation_checked_at
                     FROM skill_library_entry_state WHERE skill_id = ?1",
                    [id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .map_err(Into::into)
        })
    }

    fn entry_rows(&self) -> Result<Vec<EntryRow>> {
        self.db.with_config(|connection| {
            let rows = connection
                .prepare(
                    "SELECT skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at
                     FROM skill_library_entry_state ORDER BY skill_id ASC",
                )?
                .query_map([], |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
    }
}

fn skill<'a>(snapshot: &'a SkillLibrarySnapshot, id: &str) -> &'a SkillLibraryItem {
    snapshot
        .skills
        .iter()
        .find(|item| item.id == id)
        .expect("Skill fixture must exist")
}

/// Mirrors `skillLibrarySnapshotValidationError` and
/// `skillLibraryItemValidationError` from `src/domain/skillLibrary.ts`, so a
/// snapshot the TypeScript mapper would reject fails in Rust first.
fn assert_contract_valid(snapshot: &SkillLibrarySnapshot) {
    assert!(snapshot.catalog_revision >= 1);
    assert!(snapshot.skills.len() <= MAX_SKILLS);
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    let mut previous_order = 0;
    for item in &snapshot.skills {
        assert!(
            validate_skill_id(&item.id).is_ok(),
            "invalid id {}",
            item.id
        );
        assert!(ids.insert(item.id.clone()), "duplicate id {}", item.id);
        assert!(
            names.insert(normalize_name(&item.name)),
            "duplicate name {}",
            item.name
        );
        assert!(item.sort_order > previous_order, "order is not increasing");
        previous_order = item.sort_order;
        assert!(item.revision >= 1);
        assert_bounded(&item.name, 120);
        assert_bounded(&item.description, 600);
        assert_bounded(&item.version, 48);
        assert!(
            matches!(item.source, "local" | "imported" | "clawhub"),
            "unexpected source {}",
            item.source
        );
        assert_eq!(item.enablement_policy, "user-controlled");
        assert!(matches!(
            item.health,
            "ready" | "needs-attention" | "invalid"
        ));
        match (item.health, item.health_detail.as_deref()) {
            ("ready", None) => {}
            ("ready", Some(_)) => panic!("ready Skill must not carry a health detail"),
            (_, Some(detail)) => assert_bounded(detail, 500),
            (_, None) => panic!("non-ready Skill requires a health detail"),
        }
        if item.health == "invalid" {
            assert!(!item.enabled, "invalid Skill cannot be enabled");
        }
        assert!(!item.tags.is_empty() && item.tags.len() <= 12);
        let mut tags = HashSet::new();
        for tag in &item.tags {
            assert_bounded(tag, 60);
            assert!(tags.insert(normalize_name(tag)), "duplicate tag {tag}");
        }
        assert!(item.updated_at >= item.installed_at, "updatedAt regressed");
        assert!(item.checked_at >= item.installed_at, "checkedAt regressed");
    }
}

/// Mirrors `skillLibraryEnablementMetadataEqual`: everything except
/// `enabled`, `revision`, and a forward-moving `updatedAt` must be stable.
fn assert_enablement_metadata_stable(before: &SkillLibraryItem, after: &SkillLibraryItem) {
    assert_eq!(before.id, after.id);
    assert_eq!(before.sort_order, after.sort_order);
    assert_eq!(before.name, after.name);
    assert_eq!(before.description, after.description);
    assert_eq!(before.version, after.version);
    assert_eq!(before.source, after.source);
    assert_eq!(before.enablement_policy, after.enablement_policy);
    assert_eq!(before.health, after.health);
    assert_eq!(before.health_detail, after.health_detail);
    assert_eq!(before.installed_at, after.installed_at);
    assert_eq!(before.checked_at, after.checked_at);
    assert_eq!(before.tags, after.tags);
    assert!(after.updated_at >= before.updated_at);
    assert_eq!(after.revision, before.revision + 1);
    assert_ne!(after.enabled, before.enabled);
}

fn assert_bounded(value: &str, max_units: usize) {
    assert!(!value.is_empty(), "value must not be empty");
    assert_eq!(value, value.trim(), "value must be trimmed: {value}");
    assert!(
        value.encode_utf16().count() <= max_units,
        "value exceeds {max_units}: {value}"
    );
}

fn assert_validation(error: anyhow::Error, expected_field: &str) {
    assert!(
        matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == expected_field
        ),
        "expected validation on {expected_field}, got {error:?}"
    );
}

fn assert_not_found(error: anyhow::Error, expected_resource: &str) {
    assert!(
        matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::NotFound { resource, .. }) if *resource == expected_resource
        ),
        "expected not found on {expected_resource}, got {error:?}"
    );
}

#[cfg(windows)]
fn link_directory(source: &std::path::Path, link: &std::path::Path) -> bool {
    std::os::windows::fs::symlink_dir(source, link).is_ok()
}

#[cfg(not(windows))]
fn link_directory(source: &std::path::Path, link: &std::path::Path) -> bool {
    std::os::unix::fs::symlink(source, link).is_ok()
}

#[cfg(windows)]
fn link_file(source: &std::path::Path, link: &std::path::Path) -> bool {
    std::os::windows::fs::symlink_file(source, link).is_ok()
}

#[cfg(not(windows))]
fn link_file(source: &std::path::Path, link: &std::path::Path) -> bool {
    std::os::unix::fs::symlink(source, link).is_ok()
}

#[test]
fn load_preview_returns_markdown_for_a_valid_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    let manifest = "---\nname: Preview Skill\ndescription: Previewed.\nversion: 2.1.0\n---\n# Heading\nInstructions here.\n";
    fixture.write_skill("preview-skill", manifest)?;
    let snapshot = fixture.load()?;
    let skill = skill(&snapshot, "preview-skill");
    let preview = fixture.load_preview(&skill.id, skill.revision)?;
    assert_eq!(preview.skill_id, "preview-skill");
    assert_eq!(preview.skill_revision, skill.revision);
    assert_eq!(preview.name, "Preview Skill");
    assert_eq!(preview.description, "Previewed.");
    assert_eq!(preview.version, "2.1.0");
    assert_eq!(preview.markdown.as_deref(), Some(manifest));
    Ok(())
}

#[test]
fn load_preview_returns_null_markdown_for_a_broken_manifest() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("broken-skill", "not a manifest")?;
    let snapshot = fixture.load()?;
    let broken = skill(&snapshot, "broken-skill");
    let preview = fixture.load_preview(&broken.id, broken.revision)?;
    assert_eq!(preview.skill_id, "broken-skill");
    assert_eq!(preview.markdown, None);
    Ok(())
}

#[test]
fn load_preview_rejects_stale_revision_and_unknown_id() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("base-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let base = skill(&snapshot, "base-skill");
    assert_validation(
        fixture
            .load_preview(&base.id, base.revision + 10)
            .expect_err("stale revision must fail"),
        "expectedSkillRevision",
    );
    assert_not_found(
        fixture
            .load_preview("absent-skill", 1)
            .expect_err("unknown Skill must fail"),
        "skill",
    );
    Ok(())
}

#[test]
fn import_skill_installs_a_directory_source_as_imported() -> Result<()> {
    let fixture = Fixture::new()?;
    let source_dir = fixture.root.path().join("source-skill");
    fs::create_dir_all(&source_dir)?;
    let manifest = "---\nname: Imported Skill\ndescription: From directory.\nversion: 1.2.3\n---\n# Body\n";
    fs::write(source_dir.join("SKILL.md"), manifest)?;

    let snapshot = fixture.load()?;
    let result =
        fixture.import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)?;
    assert_eq!(result.catalog_revision, snapshot.catalog_revision + 1);
    assert_eq!(result.skill.id, "source-skill");
    assert_eq!(result.skill.source, "imported");
    assert_eq!(result.skill.revision, 1);
    assert!(!result.skill.enabled);

    let reloaded = fixture.load()?;
    let imported = skill(&reloaded, "source-skill");
    assert_eq!(imported.source, "imported");
    assert_eq!(imported.name, "Imported Skill");
    assert!(fixture.skills_dir().join("source-skill").exists());
    assert!(fixture.skills_dir().join("source-skill/SKILL.md").exists());
    Ok(())
}

#[test]
fn import_skill_installs_a_single_file_source() -> Result<()> {
    let fixture = Fixture::new()?;
    let source_file = fixture.root.path().join("file-skill.md");
    let manifest = "---\nname: File Skill\ndescription: From file.\n---\n# Body\n";
    fs::write(&source_file, manifest)?;

    let snapshot = fixture.load()?;
    let result =
        fixture.import_skill(&source_file.to_string_lossy(), snapshot.catalog_revision)?;
    assert_eq!(result.skill.id, "file-skill");
    assert_eq!(result.skill.source, "imported");
    assert!(fixture.skills_dir().join("file-skill/SKILL.md").exists());
    Ok(())
}

#[test]
fn import_skill_rejects_id_and_name_collisions() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("base-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;

    // ID collision: the source dir leaf matches an existing skill id.
    let source_dir = fixture.root.path().join("base-skill");
    fs::create_dir_all(&source_dir)?;
    fs::write(source_dir.join("SKILL.md"), BASE_MANIFEST)?;
    assert_validation(
        fixture
            .import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)
            .expect_err("id collision must fail"),
        "sourcePath",
    );

    // Name collision: different id but same normalized name.
    let source_dir2 = fixture.root.path().join("duplicate-name");
    fs::create_dir_all(&source_dir2)?;
    fs::write(
        source_dir2.join("SKILL.md"),
        "---\nname: Base Skill\ndescription: Duplicate name.\n---\n",
    )?;
    assert_validation(
        fixture
            .import_skill(&source_dir2.to_string_lossy(), snapshot.catalog_revision)
            .expect_err("name collision must fail"),
        "sourcePath",
    );

    // Verify no partial writes were left behind.
    assert!(!fixture.skills_dir().join("duplicate-name").exists());
    Ok(())
}

#[test]
fn import_skill_rejects_invalid_manifest_and_oversized_sources() -> Result<()> {
    let fixture = Fixture::new()?;
    let snapshot = fixture.load()?;

    // Invalid manifest.
    let source_dir = fixture.root.path().join("bad-manifest");
    fs::create_dir_all(&source_dir)?;
    fs::write(source_dir.join("SKILL.md"), "not a manifest")?;
    assert_validation(
        fixture
            .import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)
            .expect_err("invalid manifest must fail"),
        "manifest",
    );

    // Oversized manifest.
    let oversized_dir = fixture.root.path().join("oversized-import");
    fs::create_dir_all(&oversized_dir)?;
    let oversized_content = format!(
        "---\nname: Big\ndescription: Too large.\n---\n{}",
        "x".repeat(MAX_MANIFEST_BYTES as usize)
    );
    fs::write(oversized_dir.join("SKILL.md"), oversized_content)?;
    assert_validation(
        fixture
            .import_skill(&oversized_dir.to_string_lossy(), snapshot.catalog_revision)
            .expect_err("oversized manifest must fail"),
        "manifest",
    );

    // Invalid skill id from directory name.
    let bad_id_dir = fixture.root.path().join("Bad ID");
    fs::create_dir_all(&bad_id_dir)?;
    fs::write(bad_id_dir.join("SKILL.md"), BASE_MANIFEST)?;
    assert_validation(
        fixture
            .import_skill(&bad_id_dir.to_string_lossy(), snapshot.catalog_revision)
            .expect_err("invalid id must fail"),
        "sourcePath",
    );
    Ok(())
}

#[test]
fn import_skill_rejects_self_referential_dependency() -> Result<()> {
    let fixture = Fixture::new()?;
    let source_dir = fixture.root.path().join("self-cycle");
    fs::create_dir_all(&source_dir)?;
    fs::write(
        source_dir.join("SKILL.md"),
        "---\nname: Self Cycle\ndescription: Depends on itself.\ndependencies: [self-cycle]\n---\n",
    )?;
    let snapshot = fixture.load()?;
    assert_validation(
        fixture
            .import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)
            .expect_err("self-referential dependency must fail"),
        "manifest",
    );
    Ok(())
}

#[test]
fn import_skill_preview_works_after_import() -> Result<()> {
    let fixture = Fixture::new()?;
    let source_dir = fixture.root.path().join("previewable-skill");
    fs::create_dir_all(&source_dir)?;
    let manifest =
        "---\nname: Previewable\ndescription: Can be previewed.\n---\n# Heading\nBody text.\n";
    fs::write(source_dir.join("SKILL.md"), manifest)?;

    let snapshot = fixture.load()?;
    let result =
        fixture.import_skill(&source_dir.to_string_lossy(), snapshot.catalog_revision)?;

    let preview = fixture.load_preview(&result.skill.id, result.skill.revision)?;
    assert_eq!(preview.markdown.as_deref(), Some(manifest));
    Ok(())
}

#[test]
fn create_skill_publishes_canonical_manifest_but_returns_authored_body() -> Result<()> {
    let fixture = Fixture::new()?;
    let snapshot = fixture.load()?;
    let authored = "# Created Skill\nUse the supplied instructions exactly.";

    let result = fixture.create_skill(
        snapshot.catalog_revision,
        "created-skill",
        "Created Skill",
        "A locally authored Skill.",
        authored,
    )?;
    assert_eq!(result.catalog_revision, snapshot.catalog_revision + 1);
    assert_eq!(result.skill.id, "created-skill");
    assert_eq!(result.skill.revision, 1);
    assert_eq!(result.skill.source, "local");
    assert!(!result.skill.enabled);
    assert_eq!(result.preview.markdown.as_deref(), Some(authored));

    let persisted = fixture.load_preview(&result.skill.id, result.skill.revision)?;
    let canonical = persisted
        .markdown
        .expect("created manifest must be previewable");
    assert_ne!(canonical, authored);
    assert!(canonical.starts_with("---\nname: \"Created Skill\"\n"));
    assert!(canonical.contains("enabled-by-default: false\n---\n# Created Skill"));
    assert!(parse_manifest(&canonical).is_some());
    Ok(())
}

#[test]
fn create_skill_rejects_stale_colliding_capacity_and_unsafe_scalars_without_publication(
) -> Result<()> {
    let fixture = Fixture::new()?;
    let snapshot = fixture.load()?;
    let authored = "# Valid heading\nInstructions remain safely bounded.";
    assert_validation(
        fixture
            .create_skill(
                snapshot.catalog_revision + 1,
                "stale-skill",
                "Stale Skill",
                "Must not be created.",
                authored,
            )
            .expect_err("stale catalog must block create"),
        "expectedCatalogRevision",
    );
    assert!(!fixture.skills_dir().join("stale-skill").exists());

    let unsafe_result = fixture.store.create_skill(
        &fixture.db,
        SkillLibraryCreateInput {
            action: "create".to_owned(),
            expected_catalog_revision: snapshot.catalog_revision,
            id: "unsafe-skill".to_owned(),
            name: "Unsafe \" Skill".to_owned(),
            description: "Cannot round-trip through strict frontmatter.".to_owned(),
            version: "1.0.0".to_owned(),
            tags: vec!["local".to_owned()],
            markdown: authored.to_owned(),
        },
    );
    assert_validation(
        unsafe_result.expect_err("unsafe scalar must be rejected"),
        "name",
    );
    assert!(!fixture.skills_dir().join("unsafe-skill").exists());

    fixture.write_skill("existing-skill", BASE_MANIFEST)?;
    let current = fixture.load()?;
    assert_validation(
        fixture
            .create_skill(
                current.catalog_revision,
                "existing-skill",
                "Different Name",
                "An identifier collision.",
                authored,
            )
            .expect_err("identifier collision must block create"),
        "id",
    );

    for index in 0..(MAX_SKILLS - 1) {
        fixture.write_skill(
            &format!("capacity-{index:03}"),
            &format!(
                "---\nname: Capacity {index:03}\ndescription: Capacity entry.\n---\n# Heading\nBody.\n"
            ),
        )?;
    }
    let full = fixture.load()?;
    assert_eq!(full.skills.len(), MAX_SKILLS);
    assert_validation(
        fixture
            .create_skill(
                full.catalog_revision,
                "overflow-skill",
                "Overflow Skill",
                "Must not exceed capacity.",
                authored,
            )
            .expect_err("capacity must block create"),
        "catalog",
    );
    assert!(!fixture.skills_dir().join("overflow-skill").exists());
    Ok(())
}

#[test]
fn validation_persists_invalid_state_and_clears_it_after_content_change() -> Result<()> {
    let fixture = Fixture::new()?;
    let snapshot = fixture.load()?;
    let created = fixture.create_skill(
        snapshot.catalog_revision,
        "checked-skill",
        "Checked Skill",
        "Tracks validation state.",
        "This body deliberately omits a Markdown heading and has instructions.",
    )?;
    let invalid = fixture.validate_skill(&created.skill.id, created.skill.revision)?;
    assert_eq!(invalid.catalog_revision, created.catalog_revision);
    assert_eq!(invalid.report.status, "invalid");
    assert_eq!(invalid.skill.revision, created.skill.revision + 1);
    assert_eq!(invalid.skill.health, "invalid");
    assert!(!invalid.skill.enabled);
    assert_eq!(invalid.report.checked_at, invalid.skill.checked_at);
    assert_eq!(
        invalid
            .report
            .diagnostics
            .iter()
            .map(|diagnostic| diagnostic.code.as_str())
            .collect::<Vec<_>>(),
        ["missing-heading", "missing-instructions"]
    );
    let persisted_state = fixture.validation_state("checked-skill")?;
    assert!(persisted_state.0.is_some());
    assert_eq!(persisted_state.1.as_deref(), Some("invalid"));
    assert_eq!(
        persisted_state.2.as_deref(),
        Some(invalid.report.checked_at.as_str())
    );

    let Fixture {
        root: _root,
        data_dir,
        db,
        store,
    } = fixture;
    drop((db, store));
    let db = AppDatabase::open_at(data_dir.clone())?;
    let store = SkillLibraryStore::new(&data_dir);
    store.initialize()?;
    let reloaded = store.load(&db)?;
    assert_contract_valid(&reloaded);
    let reloaded_skill = skill(&reloaded, "checked-skill");
    assert_eq!(reloaded_skill.health, "invalid");
    assert_eq!(reloaded_skill.revision, invalid.skill.revision);

    fs::write(
        data_dir.join("skills/checked-skill/SKILL.md"),
        "---\nname: Checked Skill\ndescription: Tracks validation state.\nversion: 1.0.0\ntags: [local]\nenabled-by-default: false\n---\n# Checked\nUse bounded instructions.\n",
    )?;
    let reset = store.load(&db)?;
    assert_contract_valid(&reset);
    let reset_skill = skill(&reset, "checked-skill");
    assert_eq!(reset_skill.health, "ready");
    assert_eq!(reset_skill.revision, invalid.skill.revision + 1);
    let cleared: (Option<String>, Option<String>, Option<String>) =
        db.with_config(|connection| {
            connection
                .query_row(
                    "SELECT validation_fingerprint, validation_status, validation_checked_at
                 FROM skill_library_entry_state WHERE skill_id = 'checked-skill'",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .map_err(Into::into)
        })?;
    assert_eq!(cleared, (None, None, None));
    Ok(())
}

#[test]
fn package_artifact_survives_delete_and_can_be_reimported() -> Result<()> {
    let fixture = Fixture::new()?;
    let snapshot = fixture.load()?;
    let created = fixture.create_skill(
        snapshot.catalog_revision,
        "packaged-skill",
        "Packaged Skill",
        "Can be stored as a local package.",
        "# Package Skill\nUse this self-contained package safely.",
    )?;
    let artifact = fixture.package_skill(&created.skill.id, created.skill.revision)?;
    assert_eq!(artifact.format, "local-skill-directory");
    assert_eq!(artifact.entry_count, 1);
    assert_eq!(artifact.skill_revision, created.skill.revision);
    assert_eq!(artifact.preview_revision, created.skill.revision);
    assert_eq!(artifact.checksum.len(), 16);
    let serialized = serde_json::to_string(&artifact)?;
    assert!(!serialized.contains("skill-packages"));
    assert!(!serialized.contains(fixture.data_dir.to_string_lossy().as_ref()));

    let package_source = fixture
        .packages_dir()
        .join(&artifact.artifact_id)
        .join(&artifact.skill_id);
    assert!(package_source.join("SKILL.md").is_file());
    let deleted = fixture.delete_skill(
        &created.skill.id,
        created.catalog_revision,
        created.skill.revision,
    )?;
    assert_eq!(deleted.catalog_revision, created.catalog_revision + 1);
    assert!(package_source.join("SKILL.md").is_file());
    assert!(!fixture.skills_dir().join("packaged-skill").exists());

    let imported =
        fixture.import_skill(&package_source.to_string_lossy(), deleted.catalog_revision)?;
    assert_eq!(imported.skill.id, "packaged-skill");
    assert_eq!(imported.skill.source, "imported");
    assert!(fixture
        .skills_dir()
        .join("packaged-skill/SKILL.md")
        .is_file());
    Ok(())
}

#[test]
fn delete_checks_stale_revisions_real_dependencies_and_protected_source() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("base-skill", BASE_MANIFEST)?;
    fixture.write_skill(
        "dependent-skill",
        "---\nname: Dependent Skill\ndescription: References the base.\ndependencies: [base-skill]\n---\n# Dependent\nInstructions.\n",
    )?;
    let snapshot = fixture.load()?;
    let base = skill(&snapshot, "base-skill").clone();
    let dependent = skill(&snapshot, "dependent-skill").clone();
    assert_validation(
        fixture
            .delete_skill(&base.id, snapshot.catalog_revision, base.revision + 1)
            .expect_err("stale delete revision must fail"),
        "expectedSkillRevision",
    );
    assert_validation(
        fixture
            .delete_skill(&base.id, snapshot.catalog_revision, base.revision)
            .expect_err("disabled dependent still blocks deletion"),
        "dependency",
    );
    let deleted_dependent =
        fixture.delete_skill(&dependent.id, snapshot.catalog_revision, dependent.revision)?;
    let after_dependent = fixture.load()?;
    let base_after = skill(&after_dependent, "base-skill").clone();
    fixture.db.with_config_mut(|connection| {
        connection.execute(
            "UPDATE skill_library_entry_state SET source = 'builtin' WHERE skill_id = 'base-skill'",
            [],
        )?;
        Ok(())
    })?;
    assert_validation(
        fixture
            .delete_skill(
                &base_after.id,
                deleted_dependent.catalog_revision,
                base_after.revision,
            )
            .expect_err("protected source must not be deleted"),
        "source",
    );
    Ok(())
}

#[test]
fn delete_skill_rejects_when_active_pipeline_references_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    fixture.seed_pipeline_ledger_row(
        "pipeline-active-1",
        "/workspace/alpha",
        "running",
        Some(
            r#"{"revision":3,"stages":[{"id":"design","enabled":true,"required":true,"label":"Design","description":"","preferredModelId":"","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;

    let err = fixture
        .delete_skill(&target.id, snapshot.catalog_revision, target.revision)
        .expect_err("active pipeline binding must block delete");
    assert_validation(err, "skill");

    // Skill remains in catalog + on disk.
    let after = fixture.load()?;
    assert!(
        after.skills.iter().any(|s| s.id == "deleteable-skill"),
        "skill must remain in catalog after blocked delete"
    );
    assert!(
        fixture
            .skills_dir()
            .join("deleteable-skill/SKILL.md")
            .is_file(),
        "skill source file must remain untouched"
    );

    // Bindings query returns the expected reference; verify shape directly.
    let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
        &fixture.db,
        "deleteable-skill",
    )?;
    assert_eq!(bindings.len(), 1);
    let formatted = bindings[0].to_string();
    assert!(
        formatted.contains("/workspace/alpha"),
        "binding ref must mention workspace path: {formatted}"
    );
    assert!(
        formatted.contains("design"),
        "binding ref must mention stage id: {formatted}"
    );
    assert!(
        formatted.contains("Design"),
        "binding ref must mention stage label: {formatted}"
    );
    Ok(())
}

#[test]
fn delete_skill_succeeds_when_only_terminal_pipeline_references_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    fixture.seed_pipeline_ledger_row(
        "pipeline-terminal-1",
        "/workspace/alpha",
        "completed",
        Some(
            r#"{"revision":1,"stages":[{"id":"design","enabled":true,"required":true,"label":"Design","description":"","preferredModelId":"","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;

    let deleted =
        fixture.delete_skill(&target.id, snapshot.catalog_revision, target.revision)?;
    assert_eq!(deleted.removed_skill_id, "deleteable-skill");
    assert!(
        !fixture.skills_dir().join("deleteable-skill").exists(),
        "terminal pipeline must not block delete"
    );
    Ok(())
}

#[test]
fn delete_skill_lists_all_referencing_stages_across_pipelines() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    fixture.seed_pipeline_ledger_row(
        "pipeline-active-A",
        "/workspace/alpha",
        "running",
        Some(
            r#"{"revision":1,"stages":[{"id":"design","label":"Design","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;
    fixture.seed_pipeline_ledger_row(
        "pipeline-active-B",
        "/workspace/beta",
        "dispatched",
        Some(
            r#"{"revision":1,"stages":[{"id":"review","label":"Review","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;

    let err = fixture
        .delete_skill(&target.id, snapshot.catalog_revision, target.revision)
        .expect_err("active bindings across pipelines must block delete");
    assert_validation(err, "skill");

    let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
        &fixture.db,
        "deleteable-skill",
    )?;
    assert_eq!(bindings.len(), 2);
    let detail =
        crate::services::skill_library::bindings::format_skill_binding_error(&bindings)
            .expect("non-empty bindings produce error detail");
    assert!(
        detail.starts_with("Skill is bound to Stage records: "),
        "prefix must match Mock parity: {detail}"
    );
    assert!(
        detail.contains("/workspace/alpha / design (Design)"),
        "alpha ref must appear: {detail}"
    );
    assert!(
        detail.contains("/workspace/beta / review (Review)"),
        "beta ref must appear: {detail}"
    );
    Ok(())
}

#[test]
fn delete_skill_skips_pipeline_with_corrupt_stages_snapshot() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    // Active pipeline, but corrupt JSON — must be skipped, not block delete.
    fixture.seed_pipeline_ledger_row(
        "pipeline-corrupt",
        "/workspace/alpha",
        "running",
        Some(r"{not valid json"),
    )?;

    let deleted =
        fixture.delete_skill(&target.id, snapshot.catalog_revision, target.revision)?;
    assert_eq!(deleted.removed_skill_id, "deleteable-skill");
    assert!(
        !fixture.skills_dir().join("deleteable-skill").exists(),
        "corrupt stages_snapshot_json must not block delete"
    );
    Ok(())
}

#[test]
fn import_skill_rechecks_the_catalog_revision_before_publication() -> Result<()> {
    let fixture = Fixture::new()?;
    let snapshot = fixture.load()?;
    let source = fixture.root.path().join("stale-import");
    fs::create_dir_all(&source)?;
    fs::write(
        source.join("SKILL.md"),
        "---\nname: Stale Import\ndescription: Must see catalog change.\n---\n# Import\nInstructions.\n",
    )?;
    fixture.write_skill("external-change", BASE_MANIFEST)?;
    assert_validation(
        fixture
            .import_skill(&source.to_string_lossy(), snapshot.catalog_revision)
            .expect_err("import must reject a stale catalog revision"),
        "expectedCatalogRevision",
    );
    assert!(!fixture.skills_dir().join("stale-import").exists());
    Ok(())
}

fn registry_candidate(name: &str, version: &str) -> super::SkillLibraryRegistryCandidate {
    super::SkillLibraryRegistryCandidate {
        name: name.to_owned(),
        description: "A ClawHub-authored Skill candidate for deterministic tests.".to_owned(),
        version: version.to_owned(),
        tags: vec!["clawhub".to_owned()],
        markdown: "# ClawHub Candidate\n\nDeterministic bounded instructions for the registry mutation tests.".to_owned(),
    }
}

fn registry_install_request(
    catalog_revision: i64,
    generated_id: &str,
    name: &str,
    version: &str,
) -> super::SkillLibraryRegistryMutationRequest {
    super::SkillLibraryRegistryMutationRequest {
        action: "install".to_owned(),
        expected_catalog_revision: catalog_revision,
        skill_id: None,
        expected_skill_revision: None,
        generated_skill_id: Some(generated_id.to_owned()),
        candidate: registry_candidate(name, version),
    }
}

fn registry_update_request(
    action: &str,
    catalog_revision: i64,
    skill_id: &str,
    skill_revision: i64,
    name: &str,
    version: &str,
) -> super::SkillLibraryRegistryMutationRequest {
    super::SkillLibraryRegistryMutationRequest {
        action: action.to_owned(),
        expected_catalog_revision: catalog_revision,
        skill_id: Some(skill_id.to_owned()),
        expected_skill_revision: Some(skill_revision),
        generated_skill_id: None,
        candidate: registry_candidate(name, version),
    }
}

#[test]
fn registry_install_publishes_a_disabled_clawhub_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    let initial = fixture.load()?;
    assert_eq!(initial.catalog_revision, 1);

    let installed = fixture.store.registry_mutation(
        &fixture.db,
        registry_install_request(1, "clawhub-test-skill", "Context Lens", "1.4.0"),
    )?;
    assert_eq!(installed.action, "install");
    assert_eq!(installed.catalog_revision, 2);
    assert_eq!(installed.skill.source, "clawhub");
    assert_eq!(installed.skill.enablement_policy, "user-controlled");
    assert!(!installed.skill.enabled);
    assert_eq!(installed.skill.health, "ready");
    assert_eq!(installed.skill.version, "1.4.0");
    assert_eq!(installed.skill.revision, 1);
    assert_eq!(installed.preview.skill_id, installed.skill.id);
    assert_eq!(
        installed.preview.markdown.as_deref(),
        Some("# ClawHub Candidate\n\nDeterministic bounded instructions for the registry mutation tests.")
    );

    let snapshot = fixture.load()?;
    assert_eq!(snapshot.catalog_revision, 2);
    let skill = skill(&snapshot, "clawhub-test-skill");
    assert_eq!(skill.source, "clawhub");
    assert!(!skill.enabled);
    assert_eq!(skill.version, "1.4.0");
    // The published manifest is readable and valid on disk.
    let preview = fixture.load_preview("clawhub-test-skill", 1)?;
    assert_eq!(preview.name, "Context Lens");
    assert!(preview.markdown.is_some());
    Ok(())
}

#[test]
fn registry_update_advances_an_installed_clawhub_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    let installed = fixture.store.registry_mutation(
        &fixture.db,
        registry_install_request(1, "clawhub-update-skill", "Context Lens", "1.2.0"),
    )?;
    assert_eq!(installed.catalog_revision, 2);

    let updated = fixture.store.registry_mutation(
        &fixture.db,
        registry_update_request(
            "update",
            2,
            "clawhub-update-skill",
            1,
            "Context Lens",
            "1.4.0",
        ),
    )?;
    assert_eq!(updated.action, "update");
    assert_eq!(
        updated.catalog_revision, 2,
        "update must not bump the catalog revision"
    );
    assert_eq!(updated.skill.revision, 2);
    assert_eq!(updated.skill.version, "1.4.0");
    assert_eq!(updated.skill.source, "clawhub");
    assert_eq!(updated.skill.health, "ready");

    let snapshot = fixture.load()?;
    assert_eq!(snapshot.catalog_revision, 2);
    let skill = skill(&snapshot, "clawhub-update-skill");
    assert_eq!(skill.revision, 2);
    assert_eq!(skill.version, "1.4.0");
    let preview = fixture.load_preview("clawhub-update-skill", 2)?;
    assert_eq!(preview.version, "1.4.0");
    Ok(())
}

#[test]
fn registry_replace_flips_source_and_disables_a_same_named_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    let created = fixture.create_skill(
        1,
        "release-notes-local",
        "Release Notes",
        "A local Skill that collides with a ClawHub entry name.",
        "# Release Notes\n\nLocal deterministic instructions for the replace test.",
    )?;
    assert_eq!(created.catalog_revision, 2);
    assert_eq!(created.skill.source, "local");

    let replaced = fixture.store.registry_mutation(
        &fixture.db,
        registry_update_request(
            "replace",
            2,
            "release-notes-local",
            1,
            "Release Notes",
            "1.2.0",
        ),
    )?;
    assert_eq!(replaced.action, "replace");
    assert_eq!(
        replaced.catalog_revision, 2,
        "replace must not bump the catalog revision"
    );
    assert_eq!(replaced.skill.source, "clawhub");
    assert!(!replaced.skill.enabled);
    assert_eq!(replaced.skill.version, "1.2.0");
    assert_eq!(replaced.skill.revision, 2);

    let snapshot = fixture.load()?;
    let skill = skill(&snapshot, "release-notes-local");
    assert_eq!(skill.source, "clawhub");
    assert!(!skill.enabled);
    assert_eq!(skill.version, "1.2.0");
    assert_eq!(skill.health, "ready");
    Ok(())
}

#[test]
fn registry_mutation_rejects_stale_revisions_and_invalid_shapes() -> Result<()> {
    let fixture = Fixture::new()?;
    let installed = fixture.store.registry_mutation(
        &fixture.db,
        registry_install_request(1, "clawhub-guard-skill", "Context Lens", "1.2.0"),
    )?;

    // Stale catalog revision on install.
    assert_validation(
        fixture
            .store
            .registry_mutation(
                &fixture.db,
                registry_install_request(1, "clawhub-second", "Dependency Ledger", "1.3.0"),
            )
            .expect_err("install must reject a stale catalog revision"),
        "expectedCatalogRevision",
    );
    assert!(!fixture.skills_dir().join("clawhub-second").exists());

    // Update with a stale skill revision.
    assert_validation(
        fixture
            .store
            .registry_mutation(
                &fixture.db,
                registry_update_request(
                    "update",
                    installed.catalog_revision,
                    "clawhub-guard-skill",
                    5,
                    "Context Lens",
                    "1.4.0",
                ),
            )
            .expect_err("update must reject a stale skill revision"),
        "expectedSkillRevision",
    );

    // Update a non-ClawHub Skill is refused.
    let created = fixture.create_skill(
        installed.catalog_revision,
        "local-guard",
        "Local Guard",
        "A local Skill that must not be updated by ClawHub.",
        "# Local Guard\n\nLocal instructions must stay local.",
    )?;
    let catalog_revision = created.catalog_revision;
    assert_validation(
        fixture
            .store
            .registry_mutation(
                &fixture.db,
                registry_update_request(
                    "update",
                    catalog_revision,
                    "local-guard",
                    1,
                    "Local Guard",
                    "1.1.0",
                ),
            )
            .expect_err("update must require a clawhub source"),
        "skillId",
    );

    // Replacing an existing ClawHub Skill is refused (must use update).
    assert_validation(
        fixture
            .store
            .registry_mutation(
                &fixture.db,
                registry_update_request(
                    "replace",
                    catalog_revision,
                    "clawhub-guard-skill",
                    1,
                    "Context Lens",
                    "1.4.0",
                ),
            )
            .expect_err("replace must refuse an existing clawhub source"),
        "skillId",
    );

    // Candidate/name mismatch is refused.
    assert_validation(
        fixture
            .store
            .registry_mutation(
                &fixture.db,
                registry_update_request(
                    "update",
                    catalog_revision,
                    "clawhub-guard-skill",
                    1,
                    "Different Name",
                    "1.4.0",
                ),
            )
            .expect_err("update must refuse a name mismatch"),
        "candidate",
    );

    // Invalid request shapes are refused before any write.
    let invalid_action = registry_update_request(
        "install",
        1,
        "clawhub-guard-skill",
        1,
        "Context Lens",
        "1.4.0",
    );
    assert_validation(
        fixture
            .store
            .registry_mutation(&fixture.db, invalid_action)
            .expect_err("install requires a generated id shape"),
        "skillId",
    );
    Ok(())
}

#[test]
fn registry_install_rejects_a_same_named_skill_and_leaves_no_directory() -> Result<()> {
    // Both the publish preflight and the final transaction re-check the
    // name graph; a same-named Skill already in the catalog must block the
    // install before any directory is published.
    let fixture = Fixture::new()?;
    let generated = "clawhub-collision";
    fixture.write_skill(
        "existing-same-name",
        "---\nname: Collision Name\ndescription: Same normalized name.\n---\n# Collision\nInstructions.\n",
    )?;
    let snapshot = fixture.load()?;
    assert_validation(
        fixture
            .store
            .registry_mutation(
                &fixture.db,
                registry_install_request(
                    snapshot.catalog_revision,
                    generated,
                    "Collision Name",
                    "1.0.0",
                ),
            )
            .expect_err("same-named Skill must block registry install"),
        "skillId",
    );
    assert!(
        !fixture.skills_dir().join(generated).exists(),
        "no partial directory may remain after a rejected install"
    );
    Ok(())
}
