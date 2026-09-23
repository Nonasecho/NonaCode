//! Store helpers split out of `store.rs` (#11).
//!
//! Child of `store`; `pub(crate)` keeps the parent glob re-export legal.

use super::*;

impl SkillLibraryStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        Self {
            root: data_dir.as_ref().join(SKILL_ROOT_DIR),
            package_root: data_dir.as_ref().join(SKILL_PACKAGE_ROOT_DIR),
            mutation_guard: Arc::new(Mutex::new(())),
            next_mutation_id: Arc::new(AtomicU64::new(1)),
        }
    }

    /// Creates the app-owned catalog root and proves it is a real, readable
    /// directory. The root is code-owned; IPC callers cannot supply a path.
    pub fn initialize(&self) -> Result<()> {
        self.ensure_root()?;
        self.ensure_package_root()?;
        fs::read_dir(&self.root).context("read Skill catalog root")?;
        fs::read_dir(&self.package_root).context("read Skill package root")?;
        Ok(())
    }

    pub fn load(&self, db: &AppDatabase) -> Result<SkillLibrarySnapshot> {
        let _catalog_guard = self.lock_catalog()?;
        let scanned = self.scan()?;
        let now = now_iso();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill catalog reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill catalog reconciliation")?;
            Ok(SkillLibrarySnapshot {
                catalog_revision: reconciled.catalog_revision,
                capabilities: tauri_capabilities(),
                skills: reconciled
                    .projected
                    .into_iter()
                    .map(|entry| entry.item)
                    .collect(),
            })
        })
    }

    pub fn set_enablement(
        &self,
        db: &AppDatabase,
        input: SkillLibraryEnablementInput,
    ) -> Result<SkillLibraryEnablementResult> {
        validate_enablement_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let next_enabled = input.action == "enable";
        let scanned = self.scan()?;
        let now = now_iso();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill enablement transaction")?;
            let mut reconciled = reconcile(&transaction, &scanned, &now)?;
            let target = find_projected(&reconciled.projected, &input.skill_id)?.clone();
            if target.item.revision != input.expected_skill_revision {
                return validation("expectedSkillRevision");
            }
            if target.item.enabled == next_enabled || target.item.health == "invalid" {
                return validation("action");
            }
            check_dependency_guard(&reconciled.projected, &target, next_enabled)?;

            let stored = reconciled
                .entries
                .get_mut(&input.skill_id)
                .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
            stored.enabled = next_enabled;
            stored.revision += 1;
            // `updated_at` stays on the last reconciled filesystem observation so
            // the contract's enablement merge sees stable `updatedAt`/`checkedAt`
            // metadata; the enablement change itself is carried by `revision`.
            persist_entry(&transaction, &input.skill_id, stored)?;

            reconciled.projected = project_entries(&scanned, &reconciled.entries);
            let skill = find_projected(&reconciled.projected, &input.skill_id)?
                .item
                .clone();
            transaction
                .commit()
                .context("commit Skill enablement transaction")?;
            Ok(SkillLibraryEnablementResult {
                action: input.action,
                catalog_revision: reconciled.catalog_revision,
                skill,
            })
        })
    }

    /// Reads the on-disk `SKILL.md` for one skill and returns a bounded preview.
    /// No writes, no config touch, no reconciliation. A broken manifest yields
    /// `markdown: None` rather than an error so the UI can still show metadata.
    pub fn load_preview(
        &self,
        db: &AppDatabase,
        input: SkillLibraryPreviewInput,
    ) -> Result<SkillLibraryPreview> {
        validate_preview_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let scanned = self.scan()?;
        let now = now_iso();
        let snapshot = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill preview reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill preview reconciliation")?;
            Ok::<_, anyhow::Error>(reconciled)
        })?;
        let target = find_projected(&snapshot.projected, &input.skill_id)?;
        if target.item.revision != input.expected_skill_revision {
            return validation("expectedSkillRevision");
        }
        // Re-read the manifest bytes for the preview through the same direct-child
        // and no-link checks used by mutations. The preview never exposes a path.
        let canonical_root = self.canonical_skill_root()?;
        let markdown = self
            .read_owned_manifest(&canonical_root, &input.skill_id)
            .ok()
            .and_then(|bytes| std::str::from_utf8(&bytes).ok().map(str::to_owned))
            .filter(|text| parse_manifest(text).is_some());
        Ok(SkillLibraryPreview {
            skill_id: target.item.id.clone(),
            skill_revision: target.item.revision,
            name: target.item.name.clone(),
            description: target.item.description.clone(),
            version: target.item.version.clone(),
            markdown,
        })
    }

    /// Renders a strict, scanner-valid manifest and publishes it through an
    /// app-owned staging directory. The process-local catalog guard intentionally
    /// spans only bounded local I/O plus the config transitions so concurrent
    /// commands cannot observe a half-published Skill.
    pub fn create_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryCreateInput,
    ) -> Result<SkillLibraryCreateResult> {
        validate_create_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let manifest_bytes = render_canonical_manifest(&input)?;
        let canonical_root = self.canonical_skill_root()?;

        let initial = self.reconcile_current(db, "create preflight")?;
        check_create_preconditions(&initial, &input)?;
        let staging = self.create_staging_directory(&canonical_root, "skill-create")?;
        let destination = canonical_root.join(&input.id);
        let mut published = false;
        let result = (|| -> Result<SkillLibraryCreateResult> {
            write_new_manifest(&staging, &manifest_bytes)?;

            // Reconcile once more immediately before publication. This catches
            // catalog changes made outside this process while the bounded staging
            // write was in progress without exposing any filesystem details.
            let current = self.reconcile_current(db, "create publish preflight")?;
            check_create_preconditions(&current, &input)?;
            ensure_child_absent(&destination, "id")?;
            self.publish_staged_directory(&canonical_root, &staging, &destination)?;
            published = true;

            let now = now_iso();
            db.with_config_mut(|connection| {
                let transaction = connection
                    .transaction()
                    .context("start Skill create catalog reconciliation")?;
                let scanned = self.scan()?;
                let reconciled = reconcile(&transaction, &scanned, &now)?;
                let skill = find_projected(&reconciled.projected, &input.id)?
                    .item
                    .clone();
                transaction
                    .commit()
                    .context("commit Skill create catalog reconciliation")?;
                Ok(SkillLibraryCreateResult {
                    catalog_revision: reconciled.catalog_revision,
                    skill: skill.clone(),
                    // The create correspondence contract deliberately returns the
                    // authored body. Subsequent previews return canonical SKILL.md.
                    preview: SkillLibraryPreview {
                        skill_id: skill.id,
                        skill_revision: skill.revision,
                        name: skill.name,
                        description: skill.description,
                        version: skill.version,
                        markdown: Some(input.markdown.clone()),
                    },
                })
            })
        })();

        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                if published {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &destination,
                        "create-compensation",
                    );
                } else {
                    self.cleanup_owned_directory(&canonical_root, &staging, "create-staging");
                }
                Err(error)
            }
        }
    }

    /// Runs structural validation over the current persisted manifest. Only the
    /// code-owned status/fingerprint/timestamp are retained; authored Markdown
    /// and diagnostic payloads remain on disk and never enter config state.
    pub fn validate_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryValidationInput,
    ) -> Result<SkillLibraryValidationResult> {
        validate_validation_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let canonical_root = self.canonical_skill_root()?;
        let manifest_bytes = self.read_owned_manifest(&canonical_root, &input.skill_id)?;
        let manifest_text = std::str::from_utf8(&manifest_bytes)
            .map_err(|_| validation::<()>("manifest").unwrap_err())?
            .to_owned();
        if parse_manifest(&manifest_text).is_none() {
            return validation("manifest");
        }
        let observed_fingerprint = fingerprint(&manifest_bytes);
        let diagnostics = derive_validation_diagnostics(&manifest_text);
        let status = validation_status(&diagnostics);
        let scanned = self.scan()?;
        let now = now_iso();

        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill validation transaction")?;
            let mut reconciled = reconcile(&transaction, &scanned, &now)?;
            let target = find_projected(&reconciled.projected, &input.skill_id)?.clone();
            if target.item.revision != input.expected_skill_revision {
                return validation("expectedSkillRevision");
            }
            let scanned_target = scanned
                .iter()
                .find(|candidate| candidate.id == input.skill_id)
                .ok_or_else(|| ServiceError::not_found("skill", "requested Skill was not found"))?;
            if scanned_target.manifest.is_none()
                || scanned_target.fingerprint != observed_fingerprint
            {
                return validation("manifest");
            }

            // A previous invalid manual validation must not prevent a corrected
            // body from being validated again. All other inherent/dependency
            // health conditions remain guards because the result contract maps a
            // validation status to exactly one projected health state.
            let mut baseline_entries = reconciled.entries.clone();
            if let Some(entry) = baseline_entries.get_mut(&input.skill_id) {
                entry.validation_fingerprint = None;
                entry.validation_status = None;
                entry.validation_checked_at = None;
            }
            let baseline = project_entries(&scanned, &baseline_entries);
            if find_projected(&baseline, &input.skill_id)?.item.health != "ready" {
                return validation("skill");
            }

            let stored = reconciled
                .entries
                .get_mut(&input.skill_id)
                .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
            if stored.fingerprint != observed_fingerprint {
                return validation("expectedSkillRevision");
            }
            stored.revision += 1;
            stored.updated_at = now.clone();
            stored.validation_fingerprint = Some(observed_fingerprint.clone());
            stored.validation_status = Some(status.to_owned());
            stored.validation_checked_at = Some(now.clone());
            if status == "invalid" {
                stored.enabled = false;
            }
            persist_entry(&transaction, &input.skill_id, stored)?;

            reconciled.projected = project_entries(&scanned, &reconciled.entries);
            let skill = find_projected(&reconciled.projected, &input.skill_id)?
                .item
                .clone();
            let report = SkillValidationReport {
                skill_id: skill.id.clone(),
                skill_revision: skill.revision,
                status: status.to_owned(),
                checked_at: now.clone(),
                diagnostics,
            };
            transaction
                .commit()
                .context("commit Skill validation transaction")?;
            Ok(SkillLibraryValidationResult {
                catalog_revision: reconciled.catalog_revision,
                preview: SkillLibraryPreview {
                    skill_id: skill.id.clone(),
                    skill_revision: skill.revision,
                    name: skill.name.clone(),
                    description: skill.description.clone(),
                    version: skill.version.clone(),
                    markdown: Some(manifest_text.clone()),
                },
                skill,
                report,
            })
        })
    }

    /// Writes a directory package below the app-owned package root. The wire
    /// result intentionally carries metadata only; no artifact path is exposed.
    pub fn package_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryPackageInput,
    ) -> Result<SkillPackageArtifact> {
        validate_package_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let canonical_root = self.canonical_skill_root()?;
        let canonical_package_root = self.canonical_package_root()?;
        let scanned = self.scan()?;
        let now = now_iso();
        let catalog = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill package reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill package reconciliation")?;
            Ok::<_, anyhow::Error>(reconciled)
        })?;
        let target = find_projected(&catalog.projected, &input.skill_id)?.clone();
        if target.item.revision != input.expected_skill_revision {
            return validation("expectedSkillRevision");
        }
        if input.expected_preview_revision != target.item.revision || target.item.health != "ready"
        {
            return validation("skill");
        }
        let manifest_bytes = self.read_owned_manifest(&canonical_root, &input.skill_id)?;
        let manifest_text = std::str::from_utf8(&manifest_bytes)
            .map_err(|_| validation::<()>("manifest").unwrap_err())?;
        if parse_manifest(manifest_text).is_none() {
            return validation("manifest");
        }
        let stored = catalog
            .entries
            .get(&input.skill_id)
            .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
        if fingerprint(&manifest_bytes) != stored.fingerprint {
            return validation("expectedSkillRevision");
        }

        let artifact_id = self.next_artifact_id(&canonical_package_root)?;
        let destination = canonical_package_root.join(&artifact_id);
        let staging = self.create_staging_directory(&canonical_package_root, "skill-package")?;
        let artifact = SkillPackageArtifact {
            artifact_id,
            skill_id: target.item.id.clone(),
            skill_revision: target.item.revision,
            preview_revision: input.expected_preview_revision,
            name: format!(
                "{}-{}.local-skill-directory",
                target.item.id, target.item.version
            ),
            format: "local-skill-directory",
            entry_count: 1,
            byte_count: manifest_bytes.len() as i64,
            checksum: fingerprint(&manifest_bytes),
            created_at: now,
        };
        let result = (|| -> Result<()> {
            let package_skill_directory = staging.join(&target.item.id);
            fs::create_dir(&package_skill_directory).context("create Skill package directory")?;
            validate_existing_direct_child(&staging, &package_skill_directory, "package")?;
            write_new_manifest(&package_skill_directory, &manifest_bytes)?;
            ensure_child_absent(&destination, "package")?;
            self.publish_staged_directory(&canonical_package_root, &staging, &destination)
        })();
        if let Err(error) = result {
            self.cleanup_owned_directory(&canonical_package_root, &staging, "package-staging");
            return Err(error);
        }
        Ok(artifact)
    }

    /// Removes a user-controlled local/imported Skill only after the on-disk
    /// member has moved out of the scanner root. Config failure restores that
    /// code-owned staging directory where possible; package artifacts stay put.
    pub fn delete_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryDeleteInput,
    ) -> Result<SkillLibraryDeleteResult> {
        validate_delete_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let canonical_root = self.canonical_skill_root()?;
        let scanned = self.scan()?;
        let now = now_iso();
        let catalog = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill delete preflight reconciliation")?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .context("commit Skill delete preflight reconciliation")?;
            Ok::<_, anyhow::Error>(reconciled)
        })?;
        if catalog.catalog_revision != input.expected_catalog_revision {
            return validation("expectedCatalogRevision");
        }
        let target = find_projected(&catalog.projected, &input.skill_id)?.clone();
        if target.item.revision != input.expected_skill_revision {
            return validation("expectedSkillRevision");
        }
        let stored = catalog
            .entries
            .get(&input.skill_id)
            .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
        if !matches!(stored.source.as_str(), "local" | "imported")
            || target.item.enablement_policy != "user-controlled"
        {
            return validation("source");
        }
        if catalog.projected.iter().any(|candidate| {
            candidate.item.id != input.skill_id && candidate.dependencies.contains(&input.skill_id)
        }) {
            return validation("dependency");
        }
        // Active-pipeline Stage→Skill binding check (Task 2.3.3 P0): refuse
        // to delete a Skill still referenced by a running Stage. Mirrors
        // Mock `MockSkillLibraryService.deleteSkill` ordering — dependency
        // check (cheap, in-process) runs first; the cross-DB binding query
        // only runs when the in-catalog graph is clean.
        let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
            db,
            &input.skill_id,
        )?;
        if let Some(detail) =
            crate::services::skill_library::bindings::format_skill_binding_error(&bindings)
        {
            return Err(ServiceError::validation("skill", detail).into());
        }

        let source = self.owned_skill_directory(&canonical_root, &input.skill_id)?;
        let deletion_staging = self.next_available_child_path(&canonical_root, "skill-delete")?;
        fs::rename(&source, &deletion_staging).context("stage Skill deletion")?;
        if let Err(error) =
            validate_existing_direct_child(&canonical_root, &deletion_staging, "skill")
        {
            self.restore_deleted_directory(&canonical_root, &deletion_staging, &source);
            return Err(error);
        }

        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start Skill delete catalog reconciliation")?;
            let re_scanned = self.scan()?;
            let reconciled = reconcile(&transaction, &re_scanned, &now)?;
            if reconciled.entries.contains_key(&input.skill_id) {
                return validation("skill");
            }
            transaction
                .commit()
                .context("commit Skill delete catalog reconciliation")?;
            Ok::<_, anyhow::Error>(SkillLibraryDeleteResult {
                catalog_revision: reconciled.catalog_revision,
                removed_skill_id: input.skill_id.clone(),
                removed_skill_revision: input.expected_skill_revision,
            })
        });
        match result {
            Ok(result) => {
                self.cleanup_owned_directory(&canonical_root, &deletion_staging, "delete-staging");
                Ok(result)
            }
            Err(error) => {
                self.restore_deleted_directory(&canonical_root, &deletion_staging, &source);
                Err(error)
            }
        }
    }

    /// Validates and atomically installs a local Skill source (directory or
    /// single `.md` file) into `~/.nonacode/skills/<id>/SKILL.md`, then lets
    /// `load()` reconcile. Rejects id/name collisions, traversal, symlinks,
    /// oversized manifests, and invalid frontmatter without partial writes.
    pub fn import_skill(
        &self,
        db: &AppDatabase,
        input: SkillLibraryImportInput,
    ) -> Result<SkillLibraryImportResult> {
        validate_import_input(&input)?;
        let _catalog_guard = self.lock_catalog()?;
        let (skill_id, manifest_bytes) = read_import_source(&input.source_path)?;
        let manifest_text = std::str::from_utf8(&manifest_bytes)
            .map_err(|_| validation::<()>("manifest").unwrap_err())?;
        let manifest = parse_manifest(manifest_text)
            .ok_or_else(|| validation::<()>("manifest").unwrap_err())?;
        if manifest
            .dependencies
            .iter()
            .any(|dependency| dependency == &skill_id)
        {
            return validation("manifest");
        }

        let canonical_root = self.canonical_skill_root()?;
        let destination = canonical_root.join(&skill_id);
        let initial = self.reconcile_current(db, "import preflight")?;
        check_import_preconditions(&initial, &input, &skill_id, &manifest)?;
        ensure_child_absent(&destination, "sourcePath")?;

        let staging = self.create_staging_directory(&canonical_root, "skill-import")?;
        let mut published = false;
        let result = (|| -> Result<SkillLibraryImportResult> {
            write_new_manifest(&staging, &manifest_bytes)?;
            let current = self.reconcile_current(db, "import publish preflight")?;
            check_import_preconditions(&current, &input, &skill_id, &manifest)?;
            ensure_child_absent(&destination, "sourcePath")?;
            self.publish_staged_directory(&canonical_root, &staging, &destination)?;
            published = true;

            let now = now_iso();
            db.with_config_mut(|connection| {
                let transaction = connection
                    .transaction()
                    .context("start Skill import catalog reconciliation")?;
                let re_scanned = self.scan()?;
                let mut reconciled = reconcile(&transaction, &re_scanned, &now)?;
                let entry = reconciled
                    .entries
                    .get_mut(&skill_id)
                    .ok_or_else(|| ServiceError::not_found("skill", "Skill state is missing"))?;
                entry.source = "imported".to_owned();
                persist_entry(&transaction, &skill_id, entry)?;
                reconciled.projected = project_entries(&re_scanned, &reconciled.entries);
                let skill = find_projected(&reconciled.projected, &skill_id)?
                    .item
                    .clone();
                transaction
                    .commit()
                    .context("commit Skill import catalog reconciliation")?;
                Ok(SkillLibraryImportResult {
                    catalog_revision: reconciled.catalog_revision,
                    skill,
                })
            })
        })();
        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                if published {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &destination,
                        "import-compensation",
                    );
                } else {
                    self.cleanup_owned_directory(&canonical_root, &staging, "import-staging");
                }
                Err(error)
            }
        }
    }

    /// ClawHub registry mutation (Task 8.3.1). Installs a new ClawHub Skill,
    /// updates an existing ClawHub Skill, or replaces a same-named non-ClawHub
    /// Skill with a ClawHub copy. Mirrors
    /// `MockSkillLibraryStore.beginRegistryMutation`/`completeRegistryMutation`
    /// against the real filesystem catalog + config state:
    ///
    /// - `install` publishes a new `skills/<generated-id>/SKILL.md` (catalog
    ///   revision bumps on membership change), the new Skill is `clawhub` /
    ///   `user-controlled` / disabled.
    /// - `update` rewrites the manifest of an existing `clawhub` Skill in place
    ///   (entry revision bumps, catalog revision stays).
    /// - `replace` rewrites the manifest of a same-named non-ClawHub Skill and
    ///   flips its stored source to `clawhub`, disables it, and resets
    ///   `installedAt` (entry revision bumps, catalog revision stays).
    ///
    /// Writes are staged and atomically published; every failure path removes
    /// the published directory (install) or restores the previous manifest
    /// (update/replace) so no half-published Skill is observable.
    pub fn registry_mutation(
        &self,
        db: &AppDatabase,
        request: SkillLibraryRegistryMutationRequest,
    ) -> Result<SkillLibraryRegistryMutationResult> {
        validate_registry_request(&request)?;
        let _catalog_guard = self.lock_catalog()?;
        let now = now_iso();
        match request.action.as_str() {
            "install" => self.registry_install(db, &request, &now),
            "update" => self.registry_update(db, &request, &now, false),
            "replace" => self.registry_update(db, &request, &now, true),
            _ => validation("action"),
        }
    }

    fn registry_install(
        &self,
        db: &AppDatabase,
        request: &SkillLibraryRegistryMutationRequest,
        now: &str,
    ) -> Result<SkillLibraryRegistryMutationResult> {
        let generated_skill_id = request.generated_skill_id.clone().ok_or_else(|| {
            ServiceError::validation("skillId", "ClawHub install requires a generated Skill ID")
        })?;
        if validate_skill_id(&generated_skill_id).is_err() {
            return validation("skillId");
        }
        let canonical_root = self.canonical_skill_root()?;
        let destination = canonical_root.join(&generated_skill_id);
        let initial = self.reconcile_current(db, "registry install preflight")?;
        check_registry_install_preconditions(&initial, request, &generated_skill_id)?;
        let manifest_bytes = render_registry_manifest(request)?;
        let staging = self.create_staging_directory(&canonical_root, "skill-registry")?;
        let mut published = false;
        let result = (|| -> Result<SkillLibraryRegistryMutationResult> {
            write_new_manifest(&staging, &manifest_bytes)?;
            let current = self.reconcile_current(db, "registry install publish preflight")?;
            check_registry_install_preconditions(&current, request, &generated_skill_id)?;
            ensure_child_absent(&destination, "skillId")?;
            self.publish_staged_directory(&canonical_root, &staging, &destination)?;
            published = true;

            let snapshot = db.with_config_mut(|connection| {
                let transaction = connection
                    .transaction()
                    .context("start ClawHub registry install reconciliation")?;
                let scanned = self.scan()?;
                let mut reconciled = reconcile(&transaction, &scanned, now)?;
                // Re-validate the name graph immediately before commit so a
                // same-named Skill published concurrently is never shadowed.
                if reconciled.projected.iter().any(|entry| {
                    entry.item.id != generated_skill_id
                        && normalize_name(&entry.item.name)
                            == normalize_name(request.candidate.name.as_str())
                }) {
                    return validation("skillId");
                }
                let stored = reconciled
                    .entries
                    .get_mut(&generated_skill_id)
                    .ok_or_else(|| {
                        ServiceError::not_found("skill", "ClawHub Skill state is missing")
                    })?;
                stored.source = "clawhub".to_owned();
                persist_entry(&transaction, &generated_skill_id, stored)?;
                reconciled.projected = project_entries(&scanned, &reconciled.entries);
                let skill = find_projected(&reconciled.projected, &generated_skill_id)?
                    .item
                    .clone();
                transaction
                    .commit()
                    .context("commit ClawHub registry install reconciliation")?;
                Ok::<_, anyhow::Error>(SkillLibraryRegistryMutationResult {
                    action: "install".to_owned(),
                    catalog_revision: reconciled.catalog_revision,
                    preview: SkillLibraryPreview {
                        skill_id: skill.id.clone(),
                        skill_revision: skill.revision,
                        name: skill.name.clone(),
                        description: skill.description.clone(),
                        version: skill.version.clone(),
                        markdown: Some(request.candidate.markdown.clone()),
                    },
                    skill,
                })
            })?;
            Ok(snapshot)
        })();
        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                if published {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &destination,
                        "registry-install-compensation",
                    );
                } else {
                    self.cleanup_owned_directory(
                        &canonical_root,
                        &staging,
                        "registry-install-staging",
                    );
                }
                Err(error)
            }
        }
    }

    fn registry_update(
        &self,
        db: &AppDatabase,
        request: &SkillLibraryRegistryMutationRequest,
        now: &str,
        replacing: bool,
    ) -> Result<SkillLibraryRegistryMutationResult> {
        let skill_id = request.skill_id.clone().ok_or_else(|| {
            ServiceError::validation("skillId", "ClawHub mutation requires a target Skill ID")
        })?;
        if validate_skill_id(&skill_id).is_err() {
            return validation("skillId");
        }
        let canonical_root = self.canonical_skill_root()?;
        let directory = self.owned_skill_directory(&canonical_root, &skill_id)?;
        let previous_manifest = self.read_owned_manifest(&canonical_root, &skill_id)?;
        let current = self.reconcile_current(db, "registry mutation preflight")?;
        check_registry_update_preconditions(&current, request, &skill_id, replacing)?;
        let manifest_bytes = render_registry_manifest(request)?;
        let manifest_path = directory.join(SKILL_MANIFEST_FILE);
        let staging = directory.join(format!(
            ".manifest-{}",
            self.next_mutation_id.fetch_add(1, Ordering::Relaxed)
        ));
        write_new_file(&staging, &manifest_bytes).context("stage ClawHub registry manifest")?;
        let published =
            fs::rename(&staging, &manifest_path).context("publish ClawHub registry manifest");
        if let Err(error) = published {
            let _ = fs::remove_file(&staging);
            return Err(error);
        }
        let result = db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start ClawHub registry mutation reconciliation")?;
            if read_catalog_revision(&transaction)? != request.expected_catalog_revision {
                return validation("expectedCatalogRevision");
            }
            let scanned = self.scan()?;
            let mut reconciled = reconcile(&transaction, &scanned, now)?;
            let stored = reconciled.entries.get_mut(&skill_id).ok_or_else(|| {
                ServiceError::not_found("skill", "ClawHub Skill state is missing")
            })?;
            stored.source = "clawhub".to_owned();
            if replacing {
                stored.enabled = false;
                stored.installed_at = now.to_owned();
            }
            persist_entry(&transaction, &skill_id, stored)?;
            reconciled.projected = project_entries(&scanned, &reconciled.entries);
            let skill = find_projected(&reconciled.projected, &skill_id)?
                .item
                .clone();
            transaction
                .commit()
                .context("commit ClawHub registry mutation reconciliation")?;
            Ok::<_, anyhow::Error>(SkillLibraryRegistryMutationResult {
                action: request.action.clone(),
                catalog_revision: reconciled.catalog_revision,
                preview: SkillLibraryPreview {
                    skill_id: skill.id.clone(),
                    skill_revision: skill.revision,
                    name: skill.name.clone(),
                    description: skill.description.clone(),
                    version: skill.version.clone(),
                    markdown: Some(request.candidate.markdown.clone()),
                },
                skill,
            })
        });
        match result {
            Ok(result) => Ok(result),
            Err(error) => {
                let _ = replace_manifest_bytes(&directory, &previous_manifest);
                Err(error)
            }
        }
    }

    fn lock_catalog(&self) -> Result<MutexGuard<'_, ()>> {
        self.mutation_guard.lock().map_err(|_| {
            ServiceError::conflict(
                "skill_library",
                "Skill catalog mutation state is unavailable",
            )
            .into()
        })
    }

    fn reconcile_current(
        &self,
        db: &AppDatabase,
        operation: &'static str,
    ) -> Result<ReconciledCatalog> {
        let scanned = self.scan()?;
        let now = now_iso();
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .with_context(|| format!("start Skill {operation} catalog reconciliation"))?;
            let reconciled = reconcile(&transaction, &scanned, &now)?;
            transaction
                .commit()
                .with_context(|| format!("commit Skill {operation} catalog reconciliation"))?;
            Ok::<_, anyhow::Error>(reconciled)
        })
    }

    fn canonical_skill_root(&self) -> Result<PathBuf> {
        self.ensure_root()?;
        let canonical = fs::canonicalize(&self.root).context("canonicalize Skill catalog root")?;
        let metadata =
            fs::symlink_metadata(&canonical).context("inspect canonical Skill catalog root")?;
        validate_real_directory(&metadata)?;
        Ok(canonical)
    }

    fn canonical_package_root(&self) -> Result<PathBuf> {
        self.ensure_package_root()?;
        let canonical =
            fs::canonicalize(&self.package_root).context("canonicalize Skill package root")?;
        let metadata =
            fs::symlink_metadata(&canonical).context("inspect canonical Skill package root")?;
        validate_real_directory(&metadata)?;
        Ok(canonical)
    }

    fn ensure_root(&self) -> Result<()> {
        match fs::symlink_metadata(&self.root) {
            Ok(metadata) => validate_real_directory(&metadata),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir_all(&self.root).context("create Skill catalog root")?;
                let metadata = fs::symlink_metadata(&self.root)
                    .context("inspect created Skill catalog root")?;
                validate_real_directory(&metadata)
            }
            Err(error) => Err(anyhow::Error::new(error).context("inspect Skill catalog root")),
        }
    }

    fn ensure_package_root(&self) -> Result<()> {
        match fs::symlink_metadata(&self.package_root) {
            Ok(metadata) => validate_real_directory(&metadata),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir_all(&self.package_root).context("create Skill package root")?;
                let metadata = fs::symlink_metadata(&self.package_root)
                    .context("inspect created Skill package root")?;
                validate_real_directory(&metadata)
            }
            Err(error) => Err(anyhow::Error::new(error).context("inspect Skill package root")),
        }
    }

    /// Reads at most [`MAX_SKILLS`] direct children in deterministic name order.
    /// Candidate names are collected into a bounded set so a hostile directory
    /// with many entries cannot grow the scan beyond the catalog limit.
    fn scan(&self) -> Result<Vec<ScannedSkill>> {
        self.ensure_root()?;
        let canonical_root =
            fs::canonicalize(&self.root).context("canonicalize Skill catalog root")?;
        let mut candidates = BTreeSet::<String>::new();
        for entry in fs::read_dir(&self.root).context("read Skill catalog root")? {
            let Ok(entry) = entry else { continue };
            let name = entry.file_name();
            let Some(id) = name.to_str() else { continue };
            if validate_skill_id(id).is_err() {
                continue;
            }
            candidates.insert(id.to_owned());
            if candidates.len() > MAX_SKILLS {
                let last = candidates
                    .iter()
                    .next_back()
                    .cloned()
                    .unwrap_or_else(|| id.to_owned());
                candidates.remove(&last);
            }
        }

        let mut scanned = Vec::with_capacity(candidates.len());
        for id in candidates {
            let path = self.root.join(&id);
            let Ok(metadata) = fs::symlink_metadata(&path) else {
                continue;
            };
            if validate_real_directory(&metadata).is_err() {
                continue;
            }
            let Ok(directory) = fs::canonicalize(&path) else {
                continue;
            };
            if directory.strip_prefix(&canonical_root).is_err() {
                continue;
            }
            scanned.push(scan_manifest(&id, &canonical_root, &directory));
        }
        tracing::info!(
            target: "skill_library",
            operation = "scan",
            item_count = scanned.len(),
            status = "completed",
        );
        Ok(scanned)
    }
}
