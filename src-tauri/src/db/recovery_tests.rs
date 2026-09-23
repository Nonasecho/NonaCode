//! Unit tests for `recovery.rs`, split out of that file (#11). //! //! Declared from the production file via `#[path]`, so `super` is still the same module. //! The body is copied verbatim: re-indenting a module body also re-indents raw string //! literal contents and silently changes fixture data.

    use std::fs;

    use anyhow::Result;
    use rusqlite::{params, Connection};
    use tempfile::tempdir;

    use super::{
        assert_snapshot_integrity, assert_upgraded_data, create_backup_set,
        create_backup_set_with_failpoint, create_supported_fixture, restore_backup_set,
        restore_backup_set_with_failpoint, snapshot_main_file_bytes, sqlite_sidecar_path,
        staging_path, AppDatabase, DatabaseVersions, CHAT_HISTORY_PATH, MEMORY_INDEX_PATH,
    };

    const SUPPORTED: DatabaseVersions = DatabaseVersions {
        chat_history: 11,
        config: 1,
        memory_index: 2,
    };
    const LATEST: DatabaseVersions = DatabaseVersions {
        chat_history: 18,
        config: 29,
        memory_index: 4,
    };

    #[test]
    fn upgrades_supported_fixtures_and_preserves_data() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        assert_eq!(create_supported_fixture(&data_dir)?, SUPPORTED);

        let database = AppDatabase::open_at(data_dir.clone())?;
        assert_upgraded_data(&database)?;
        drop(database);

        assert_eq!(assert_snapshot_integrity(&data_dir)?, LATEST);
        Ok(())
    }

    #[test]
    fn online_backup_and_restore_include_wal_resident_rows() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        let backup_dir = root.path().join("backup");
        let restore_dir = root.path().join("restore");
        create_supported_fixture(&data_dir)?;

        let chat_path = data_dir.join(CHAT_HISTORY_PATH);
        let fixture_workspace = fs::canonicalize(data_dir.join("fixture-workspace"))?
            .to_string_lossy()
            .into_owned();
        let writer = Connection::open(&chat_path)?;
        writer.pragma_update(None, "journal_mode", "WAL")?;
        writer.pragma_update(None, "wal_autocheckpoint", 0)?;
        writer.execute(
            "INSERT INTO chatHistory (
                id, title, provider_id, model, cwd, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                "wal-resident-sentinel",
                "WAL sentinel",
                "fixture-provider",
                "fixture-model",
                fixture_workspace,
                "2026-07-26T00:00:00Z"
            ],
        )?;
        let wal_path = sqlite_sidecar_path(&chat_path, "-wal");
        assert!(
            fs::metadata(&wal_path)?.len() > 0,
            "WAL fixture must contain committed pages"
        );

        assert_eq!(create_backup_set(&data_dir, &backup_dir)?, SUPPORTED);
        assert_eq!(restore_backup_set(&backup_dir, &restore_dir)?, SUPPORTED);
        let restored = Connection::open(restore_dir.join(CHAT_HISTORY_PATH))?;
        let sentinel_count: i64 = restored.query_row(
            "SELECT COUNT(*) FROM chatHistory WHERE id = 'wal-resident-sentinel'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(sentinel_count, 1);
        drop(restored);
        drop(writer);
        fs::remove_dir_all(&data_dir)?;

        let database = AppDatabase::open_at(restore_dir.clone())?;
        assert_upgraded_data(&database)?;
        drop(database);
        assert_eq!(assert_snapshot_integrity(&restore_dir)?, LATEST);
        Ok(())
    }

    #[test]
    fn refuses_existing_targets_and_cleans_failpoint_staging() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        let backup_dir = root.path().join("backup");
        create_supported_fixture(&data_dir)?;

        fs::create_dir(&backup_dir)?;
        fs::write(backup_dir.join("sentinel"), "keep")?;
        assert!(create_backup_set(&data_dir, &backup_dir).is_err());
        assert_eq!(fs::read_to_string(backup_dir.join("sentinel"))?, "keep");
        fs::remove_dir_all(&backup_dir)?;

        let backup_staging = staging_path(&backup_dir)?;
        fs::create_dir(&backup_staging)?;
        fs::write(backup_staging.join("sentinel"), "keep")?;
        assert!(create_backup_set(&data_dir, &backup_dir).is_err());
        assert_eq!(fs::read_to_string(backup_staging.join("sentinel"))?, "keep");
        fs::remove_dir_all(&backup_staging)?;

        assert!(create_backup_set_with_failpoint(&data_dir, &backup_dir, Some(1)).is_err());
        assert!(!backup_dir.exists());
        assert!(!backup_staging.exists());

        create_backup_set(&data_dir, &backup_dir)?;
        let restore_dir = root.path().join("restore");
        let restore_staging = staging_path(&restore_dir)?;

        fs::create_dir(&restore_dir)?;
        fs::write(restore_dir.join("sentinel"), "keep")?;
        assert!(restore_backup_set(&backup_dir, &restore_dir).is_err());
        assert_eq!(fs::read_to_string(restore_dir.join("sentinel"))?, "keep");
        fs::remove_dir_all(&restore_dir)?;

        fs::create_dir(&restore_staging)?;
        fs::write(restore_staging.join("sentinel"), "keep")?;
        assert!(restore_backup_set(&backup_dir, &restore_dir).is_err());
        assert_eq!(
            fs::read_to_string(restore_staging.join("sentinel"))?,
            "keep"
        );
        fs::remove_dir_all(&restore_staging)?;

        assert!(restore_backup_set_with_failpoint(&backup_dir, &restore_dir, Some(1)).is_err());
        assert!(!restore_dir.exists());
        assert!(!restore_staging.exists());
        Ok(())
    }

    #[test]
    fn restores_after_cross_database_partial_upgrade_failure() -> Result<()> {
        let root = tempdir()?;
        let data_dir = root.path().join("data");
        let backup_dir = root.path().join("backup");
        let restore_dir = root.path().join("restore");
        create_supported_fixture(&data_dir)?;
        assert_eq!(create_backup_set(&data_dir, &backup_dir)?, SUPPORTED);
        let backup_bytes = snapshot_main_file_bytes(&backup_dir)?;

        let memory = Connection::open(data_dir.join(MEMORY_INDEX_PATH))?;
        memory.pragma_update(None, "user_version", 5)?;
        drop(memory);

        let failure = AppDatabase::open_at(data_dir.clone())
            .expect_err("future memory version must reject startup migration");
        assert!(failure
            .to_string()
            .contains("failed to migrate memory index database"));
        assert_eq!(
            assert_snapshot_integrity(&data_dir)?,
            DatabaseVersions {
                chat_history: 18,
                config: 29,
                memory_index: 5,
            }
        );
        assert_eq!(assert_snapshot_integrity(&backup_dir)?, SUPPORTED);
        assert_eq!(snapshot_main_file_bytes(&backup_dir)?, backup_bytes);

        assert_eq!(restore_backup_set(&backup_dir, &restore_dir)?, SUPPORTED);
        fs::remove_dir_all(&data_dir)?;
        let restored = AppDatabase::open_at(restore_dir.clone())?;
        assert_upgraded_data(&restored)?;
        drop(restored);
        assert_eq!(assert_snapshot_integrity(&restore_dir)?, LATEST);
        Ok(())
    }
