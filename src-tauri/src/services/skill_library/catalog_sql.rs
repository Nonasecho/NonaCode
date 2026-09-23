//! Catalog SQL layer of `SkillLibraryStore`: the transaction-scoped reads/writes of the
//! skill catalog plus the pure projection/dependency logic they feed.
//!
//! Split out of `store.rs` when that file passed 2 500 lines (#11). Declared from
//! `store.rs` via `#[path]`, so `super` is still the `store` module and the private
//! types it uses (`StoredEntry`, `ScannedSkill`, ...) resolve unchanged.

use super::*;

pub(super) fn reconcile(
    transaction: &Transaction<'_>,
    scanned: &[ScannedSkill],
    now: &str,
) -> Result<ReconciledCatalog> {
    let mut catalog_revision = transaction
        .query_row(
            "SELECT catalog_revision FROM skill_library_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .context("query Skill catalog state")?
        .ok_or_else(|| {
            ServiceError::not_found("skill_library", "Skill catalog state is missing")
        })?;
    let mut entries = load_entries(transaction)?;
    let existing_ids = entries.keys().cloned().collect::<BTreeSet<_>>();
    let scanned_ids = scanned
        .iter()
        .map(|skill| skill.id.clone())
        .collect::<BTreeSet<_>>();
    let membership_changed = existing_ids != scanned_ids;
    let mut dirty = BTreeSet::new();

    for skill_id in existing_ids.difference(&scanned_ids) {
        entries.remove(skill_id);
        transaction
            .execute(
                "DELETE FROM skill_library_entry_state WHERE skill_id = ?1",
                params![skill_id],
            )
            .context("delete missing Skill state")?;
    }
    for skill in scanned {
        match entries.get_mut(&skill.id) {
            Some(stored) if stored.fingerprint != skill.fingerprint => {
                stored.fingerprint = skill.fingerprint.clone();
                stored.revision += 1;
                stored.updated_at = now.to_owned();
                stored.validation_fingerprint = None;
                stored.validation_status = None;
                stored.validation_checked_at = None;
                dirty.insert(skill.id.clone());
            }
            Some(_) => {}
            None => {
                entries.insert(
                    skill.id.clone(),
                    StoredEntry {
                        revision: 1,
                        fingerprint: skill.fingerprint.clone(),
                        enabled: skill
                            .manifest
                            .as_ref()
                            .is_some_and(|manifest| manifest.enabled_by_default),
                        source: "local".to_owned(),
                        installed_at: now.to_owned(),
                        updated_at: now.to_owned(),
                        validation_fingerprint: None,
                        validation_status: None,
                        validation_checked_at: None,
                    },
                );
                dirty.insert(skill.id.clone());
            }
        }
    }

    // Invalid, cyclic, and dependency-broken Skills are persisted disabled so a
    // restart cannot resurrect an enablement the projection already refused.
    let projected = project_entries(scanned, &entries);
    for entry in &projected {
        let Some(stored) = entries.get_mut(&entry.item.id) else {
            continue;
        };
        if stored.enabled && !entry.item.enabled {
            stored.enabled = false;
            if !dirty.contains(&entry.item.id) {
                stored.revision += 1;
                stored.updated_at = now.to_owned();
                dirty.insert(entry.item.id.clone());
            }
        }
    }
    let projected = if dirty.is_empty() {
        projected
    } else {
        project_entries(scanned, &entries)
    };
    for skill_id in &dirty {
        if let Some(entry) = entries.get(skill_id) {
            persist_entry(transaction, skill_id, entry)?;
        }
    }
    if membership_changed {
        catalog_revision += 1;
        transaction
            .execute(
                "UPDATE skill_library_state
                 SET catalog_revision = ?1, updated_at = ?2
                 WHERE singleton_id = 1",
                params![catalog_revision, now],
            )
            .context("update Skill catalog revision")?;
    }
    Ok(ReconciledCatalog {
        catalog_revision,
        entries,
        projected,
    })
}

pub(super) fn read_catalog_revision(transaction: &Transaction<'_>) -> Result<i64> {
    transaction
        .query_row(
            "SELECT catalog_revision FROM skill_library_state WHERE singleton_id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .context("query Skill catalog revision")
}

pub(super) fn load_entries(transaction: &Transaction<'_>) -> Result<BTreeMap<String, StoredEntry>> {
    let mut statement = transaction
        .prepare(
            "SELECT skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at,
                    validation_fingerprint, validation_status, validation_checked_at
             FROM skill_library_entry_state ORDER BY skill_id ASC",
        )
        .context("prepare Skill state query")?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                StoredEntry {
                    revision: row.get(1)?,
                    fingerprint: row.get(2)?,
                    enabled: row.get::<_, i64>(3)? != 0,
                    source: row.get(4)?,
                    installed_at: row.get(5)?,
                    updated_at: row.get(6)?,
                    validation_fingerprint: row.get(7)?,
                    validation_status: row.get(8)?,
                    validation_checked_at: row.get(9)?,
                },
            ))
        })
        .context("query Skill state")?
        .collect::<rusqlite::Result<BTreeMap<_, _>>>()
        .context("map Skill state rows")?;
    Ok(rows)
}

pub(super) fn persist_entry(transaction: &Transaction<'_>, skill_id: &str, entry: &StoredEntry) -> Result<()> {
    transaction
        .execute(
            "INSERT INTO skill_library_entry_state (
                skill_id, revision, content_fingerprint, enabled, source, installed_at, updated_at,
                validation_fingerprint, validation_status, validation_checked_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(skill_id) DO UPDATE SET
                revision = excluded.revision,
                content_fingerprint = excluded.content_fingerprint,
                enabled = excluded.enabled,
                source = excluded.source,
                installed_at = excluded.installed_at,
                updated_at = excluded.updated_at,
                validation_fingerprint = excluded.validation_fingerprint,
                validation_status = excluded.validation_status,
                validation_checked_at = excluded.validation_checked_at",
            params![
                skill_id,
                entry.revision,
                entry.fingerprint,
                i64::from(entry.enabled),
                entry.source,
                entry.installed_at,
                entry.updated_at,
                entry.validation_fingerprint,
                entry.validation_status,
                entry.validation_checked_at,
            ],
        )
        .context("persist Skill state")?;
    Ok(())
}

pub(super) fn find_projected<'a>(
    projected: &'a [ProjectedEntry],
    skill_id: &str,
) -> Result<&'a ProjectedEntry> {
    projected
        .iter()
        .find(|entry| entry.item.id == skill_id)
        .ok_or_else(|| ServiceError::not_found("skill", "requested Skill was not found").into())
}

/// Enabling requires every dependency to exist, be non-invalid, and already be
/// enabled. Disabling is refused while an enabled Skill depends on the target.
pub(super) fn check_dependency_guard(
    projected: &[ProjectedEntry],
    target: &ProjectedEntry,
    next_enabled: bool,
) -> Result<()> {
    if next_enabled {
        for dependency in &target.dependencies {
            let ready = projected.iter().any(|entry| {
                entry.item.id == *dependency && entry.item.health != "invalid" && entry.item.enabled
            });
            if !ready {
                return validation("dependency");
            }
        }
        return Ok(());
    }
    let referenced = projected.iter().any(|entry| {
        entry.item.enabled
            && entry.item.id != target.item.id
            && entry.dependencies.contains(&target.item.id)
    });
    if referenced {
        return validation("dependency");
    }
    Ok(())
}

/// Facts derived once per scan so name, health, and enablement decisions stay
/// consistent between the persisted state and the projected snapshot.
pub(super) struct CatalogFacts {
    names: HashMap<String, String>,
    duplicates: HashSet<String>,
    cycles: HashSet<String>,
    enabled: HashMap<String, bool>,
}

pub(super) fn project_entries(
    scanned: &[ScannedSkill],
    entries: &BTreeMap<String, StoredEntry>,
) -> Vec<ProjectedEntry> {
    let facts = derive_facts(scanned, entries);
    let by_id = scanned
        .iter()
        .map(|skill| (skill.id.as_str(), skill))
        .collect::<HashMap<_, _>>();
    scanned
        .iter()
        .enumerate()
        .filter_map(|(index, skill)| {
            let stored = entries.get(&skill.id)?;
            let name = facts
                .names
                .get(&skill.id)
                .cloned()
                .unwrap_or_else(|| invalid_display_name(&skill.id));
            let (description, version, tags, dependencies, mut health, mut health_detail) =
                match &skill.manifest {
                    None => (
                        INVALID_DESCRIPTION.to_owned(),
                        INVALID_VERSION.to_owned(),
                        vec![INVALID_TAG.to_owned()],
                        Vec::new(),
                        "invalid",
                        Some(INVALID_MANIFEST_DETAIL.to_owned()),
                    ),
                    Some(manifest) => {
                        let (health, detail) = if facts.duplicates.contains(&skill.id) {
                            ("invalid", Some(DUPLICATE_NAME_DETAIL.to_owned()))
                        } else if facts.cycles.contains(&skill.id) {
                            ("invalid", Some(DEPENDENCY_CYCLE_DETAIL.to_owned()))
                        } else if let Some(detail) = dependency_detail(manifest, &by_id, &facts) {
                            ("needs-attention", Some(detail))
                        } else {
                            ("ready", None)
                        };
                        (
                            manifest.description.clone(),
                            manifest.version.clone(),
                            manifest.tags.clone(),
                            manifest.dependencies.clone(),
                            health,
                            detail,
                        )
                    }
                };
            if health == "ready"
                && stored.validation_fingerprint.as_deref() == Some(skill.fingerprint.as_str())
            {
                match stored.validation_status.as_deref() {
                    Some("warning") => {
                        health = "needs-attention";
                        health_detail = Some(VALIDATION_WARNING_DETAIL.to_owned());
                    }
                    Some("invalid") => {
                        health = "invalid";
                        health_detail = Some(VALIDATION_INVALID_DETAIL.to_owned());
                    }
                    Some("valid") | None => {}
                    Some(_) => {
                        health = "invalid";
                        health_detail = Some(VALIDATION_INVALID_DETAIL.to_owned());
                    }
                }
            }
            let checked_at =
                if stored.validation_fingerprint.as_deref() == Some(skill.fingerprint.as_str()) {
                    stored
                        .validation_checked_at
                        .as_ref()
                        .unwrap_or(&stored.updated_at)
                        .clone()
                } else {
                    stored.updated_at.clone()
                };
            Some(ProjectedEntry {
                item: SkillLibraryItem {
                    id: skill.id.clone(),
                    revision: stored.revision,
                    sort_order: index as i64 + 1,
                    name,
                    description,
                    version,
                    source: source_str(&stored.source),
                    enablement_policy: "user-controlled",
                    enabled: facts.enabled.get(&skill.id).copied().unwrap_or(false),
                    health,
                    health_detail,
                    tags,
                    installed_at: stored.installed_at.clone(),
                    updated_at: stored.updated_at.clone(),
                    checked_at,
                },
                dependencies,
            })
        })
        .collect()
}

pub(super) fn derive_facts(scanned: &[ScannedSkill], entries: &BTreeMap<String, StoredEntry>) -> CatalogFacts {
    let cycles = dependency_cycles(scanned);
    let mut names = HashMap::new();
    let mut duplicates = HashSet::new();
    let mut used = HashSet::new();
    for skill in scanned {
        let base = match &skill.manifest {
            Some(manifest) => manifest.name.clone(),
            None => invalid_display_name(&skill.id),
        };
        if used.insert(normalize_name(&base)) {
            names.insert(skill.id.clone(), base);
            continue;
        }
        let unique = unique_display_name(&base, &skill.id, &used);
        used.insert(normalize_name(&unique));
        names.insert(skill.id.clone(), unique);
        duplicates.insert(skill.id.clone());
    }

    let by_id = scanned
        .iter()
        .map(|skill| (skill.id.as_str(), skill))
        .collect::<HashMap<_, _>>();
    let mut enabled = entries
        .iter()
        .map(|(id, entry)| (id.clone(), entry.enabled))
        .collect::<HashMap<_, _>>();
    for skill in scanned {
        if skill.manifest.is_none()
            || duplicates.contains(&skill.id)
            || cycles.contains(&skill.id)
            || entries.get(&skill.id).is_some_and(validation_is_invalid)
        {
            enabled.insert(skill.id.clone(), false);
        }
    }
    // A Skill can only stay enabled while its whole dependency closure is
    // enabled, so disabling propagates until the assignment stops changing.
    loop {
        let mut changed = false;
        for skill in scanned {
            if !enabled.get(&skill.id).copied().unwrap_or(false) {
                continue;
            }
            let Some(manifest) = &skill.manifest else {
                continue;
            };
            let ready = manifest.dependencies.iter().all(|dependency| {
                dependency_usable(dependency, &by_id, &duplicates, &cycles)
                    && enabled.get(dependency).copied().unwrap_or(false)
            });
            if !ready {
                enabled.insert(skill.id.clone(), false);
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    CatalogFacts {
        names,
        duplicates,
        cycles,
        enabled,
    }
}

pub(super) fn validation_is_invalid(entry: &StoredEntry) -> bool {
    entry.validation_fingerprint.as_deref() == Some(entry.fingerprint.as_str())
        && entry.validation_status.as_deref() == Some("invalid")
}

pub(super) fn dependency_usable(
    dependency: &str,
    by_id: &HashMap<&str, &ScannedSkill>,
    duplicates: &HashSet<String>,
    cycles: &HashSet<String>,
) -> bool {
    by_id
        .get(dependency)
        .is_some_and(|candidate| candidate.manifest.is_some())
        && !duplicates.contains(dependency)
        && !cycles.contains(dependency)
}

pub(super) fn dependency_detail(
    manifest: &SkillManifest,
    by_id: &HashMap<&str, &ScannedSkill>,
    facts: &CatalogFacts,
) -> Option<String> {
    for dependency in &manifest.dependencies {
        if !by_id.contains_key(dependency.as_str()) {
            return Some(format!("Required Skill `{dependency}` is missing."));
        }
        if !dependency_usable(dependency, by_id, &facts.duplicates, &facts.cycles) {
            return Some(format!("Required Skill `{dependency}` is invalid."));
        }
        if !facts.enabled.get(dependency).copied().unwrap_or(false) {
            return Some(format!("Required Skill `{dependency}` is disabled."));
        }
    }
    None
}

pub(super) fn dependency_cycles(scanned: &[ScannedSkill]) -> HashSet<String> {
    let dependencies = scanned
        .iter()
        .filter_map(|skill| {
            skill
                .manifest
                .as_ref()
                .map(|manifest| (skill.id.clone(), manifest.dependencies.clone()))
        })
        .collect::<HashMap<_, _>>();
    let mut states = HashMap::<String, u8>::new();
    let mut stack = Vec::new();
    let mut cycles = HashSet::new();
    for id in scanned.iter().map(|skill| skill.id.as_str()) {
        visit_dependencies(id, &dependencies, &mut states, &mut stack, &mut cycles);
    }
    cycles
}

pub(super) fn visit_dependencies(
    id: &str,
    dependencies: &HashMap<String, Vec<String>>,
    states: &mut HashMap<String, u8>,
    stack: &mut Vec<String>,
    cycles: &mut HashSet<String>,
) {
    match states.get(id).copied().unwrap_or(0) {
        2 => return,
        1 => {
            if let Some(index) = stack.iter().position(|candidate| candidate == id) {
                cycles.extend(stack[index..].iter().cloned());
            }
            return;
        }
        _ => {}
    }
    states.insert(id.to_owned(), 1);
    stack.push(id.to_owned());
    if let Some(children) = dependencies.get(id) {
        for child in children {
            if dependencies.contains_key(child) {
                visit_dependencies(child, dependencies, states, stack, cycles);
            }
        }
    }
    stack.pop();
    states.insert(id.to_owned(), 2);
}


