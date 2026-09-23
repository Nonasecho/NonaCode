//! Encrypted API-key storage for LLM providers (Task 5.3.1).
//!
//! Credentials are encrypted with AES-256-GCM under a random 256-bit master key.
//! The master key lives in the OS credential store (Windows Credential Manager,
//! DPAPI-backed and scoped to the logged-in account) — see `master_key`. On a
//! target without a store adapter, or when the store is unusable, the key falls
//! back to a machine-bound derivation from hostname + username + a fixed salt.
//!
//! Threat model, stated honestly: the OS store protects the key with the account's
//! logon credentials, so a local attacker running as that user can ask the OS to
//! decrypt it. The fallback derivation is worse — such an attacker can recompute
//! it outright. Either way the encrypted column defeats offline DB theft (a copied
//! `config.sqlite3` without the account), which is what this layer is for.

mod master_key;

use anyhow::Result;
use rusqlite::OptionalExtension;

pub struct Keystore;

impl Keystore {
    /// Encrypt a plaintext API key. Returns `(ciphertext, nonce)`.
    pub fn encrypt(plaintext: &str) -> Result<(Vec<u8>, Vec<u8>)> {
        let resolved = master_key::resolve();
        master_key::encrypt_with(&resolved.key, plaintext)
    }

    /// Decrypt a `ciphertext` + `nonce` pair back to plaintext.
    ///
    /// Credentials written before the master key moved to the OS credential store
    /// were encrypted with the machine-bound derivation, so a failure under the
    /// active key is retried with that derivation. Nothing is rewritten here: the
    /// next [`Keystore::store_credential`] re-encrypts under the active key.
    #[allow(dead_code)]
    pub fn decrypt(ciphertext: &[u8], nonce: &[u8]) -> Result<String> {
        let resolved = master_key::resolve();
        match master_key::decrypt_with(&resolved.key, ciphertext, nonce) {
            Ok(plaintext) => Ok(plaintext),
            Err(primary) => {
                let legacy = master_key::machine_bound_key();
                if legacy == resolved.key {
                    return Err(primary);
                }
                match master_key::decrypt_with(&legacy, ciphertext, nonce) {
                    Ok(plaintext) => Ok(plaintext),
                    Err(_) => Err(primary),
                }
            }
        }
    }

    /// Store an encrypted credential for a provider in the config DB.
    pub fn store_credential(
        db: &crate::db::AppDatabase,
        provider_id: &str,
        api_key: &str,
    ) -> Result<()> {
        let (ciphertext, nonce) = Self::encrypt(api_key)?;
        let now = chrono::Utc::now().to_rfc3339();
        db.with_config_mut(|conn| {
            conn.execute(
                "INSERT INTO provider_credential (provider_id, ciphertext, nonce, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(provider_id) DO UPDATE SET
                    ciphertext = excluded.ciphertext,
                    nonce = excluded.nonce,
                    updated_at = excluded.updated_at",
                rusqlite::params![provider_id, ciphertext, nonce, now],
            )?;
            conn.execute(
                "UPDATE provider_model_provider
                 SET credential_status = 'configured',
                     credential_source = 'keystore',
                     credential_updated_at = ?2
                 WHERE id = ?1",
                rusqlite::params![provider_id, now],
            )?;
            Ok(())
        })
    }

    /// Load and decrypt a provider's API key. Returns `None` if no credential
    /// is stored.
    #[allow(dead_code)]
    pub fn load_credential(
        db: &crate::db::AppDatabase,
        provider_id: &str,
    ) -> Result<Option<String>> {
        db.with_config_read(|conn| {
            let row: Option<(Vec<u8>, Vec<u8>)> = conn
                .query_row(
                    "SELECT ciphertext, nonce FROM provider_credential WHERE provider_id = ?1",
                    rusqlite::params![provider_id],
                    |row| Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .optional()?;
            match row {
                Some((ciphertext, nonce)) => {
                    let plaintext = Self::decrypt(&ciphertext, &nonce)?;
                    Ok(Some(plaintext))
                }
                None => Ok(None),
            }
        })
    }

    /// Remove a provider's stored credential.
    pub fn clear_credential(db: &crate::db::AppDatabase, provider_id: &str) -> Result<()> {
        db.with_config_mut(|conn| {
            conn.execute(
                "DELETE FROM provider_credential WHERE provider_id = ?1",
                rusqlite::params![provider_id],
            )?;
            conn.execute(
                "UPDATE provider_model_provider
                 SET credential_status = 'missing',
                     credential_source = NULL,
                     credential_updated_at = NULL
                 WHERE id = ?1",
                rusqlite::params![provider_id],
            )?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::master_key::{self, MasterKeySource};
    use super::Keystore;
    use crate::db::AppDatabase;
    use std::path::PathBuf;

    #[test]
    fn encrypt_decrypt_round_trip() {
        let plaintext = "sk-ant-api03-secret-key-12345";
        let (ciphertext, nonce) = Keystore::encrypt(plaintext).expect("encrypt");
        assert_ne!(ciphertext, plaintext.as_bytes());
        assert_eq!(nonce.len(), master_key::NONCE_LEN);
        let recovered = Keystore::decrypt(&ciphertext, &nonce).expect("decrypt");
        assert_eq!(recovered, plaintext);
    }

    /// An install that predates the OS credential store has credentials encrypted
    /// with the machine-bound key. Reading them must keep working after the
    /// upgrade, whichever key this process happens to use.
    #[test]
    fn decrypt_reads_credentials_written_with_the_machine_bound_key() {
        let plaintext = "sk-legacy-machine-bound";
        let (ciphertext, nonce) =
            master_key::encrypt_with(&master_key::machine_bound_key(), plaintext).expect("encrypt");
        let recovered =
            Keystore::decrypt(&ciphertext, &nonce).expect("legacy credential must stay readable");
        assert_eq!(recovered, plaintext);
    }

    /// The other direction: once the OS store supplies the key, new ciphertext must
    /// be unreachable with the reproducible derivation.
    #[test]
    fn encrypt_uses_the_active_key_rather_than_the_legacy_derivation() {
        let (ciphertext, nonce) = Keystore::encrypt("sk-active").expect("encrypt");
        if master_key::resolve().source == MasterKeySource::MachineBound {
            return;
        }
        assert!(
            master_key::decrypt_with(&master_key::machine_bound_key(), &ciphertext, &nonce).is_err(),
            "a credential written under the OS-store key must not decrypt under the derivation"
        );
    }

    #[test]
    fn store_load_clear_round_trip() {
        let tempdir = tempfile::tempdir().expect("create temp dir");
        let db = AppDatabase::open_at(PathBuf::from(tempdir.path())).expect("open db");
        crate::services::provider_model_settings::store::seed_provider_fixture(&db)
            .expect("seed provider fixture");

        let provider_id = "openai";
        let api_key = "sk-test-store-load-clear-key";
        assert_eq!(
            Keystore::load_credential(&db, provider_id).expect("load before store"),
            None,
            "no credential should be present initially"
        );

        Keystore::store_credential(&db, provider_id, api_key).expect("store");
        let loaded = Keystore::load_credential(&db, provider_id).expect("load after store");
        assert_eq!(loaded.as_deref(), Some(api_key));

        // Storing again overwrites the previous value.
        let rotated = "sk-rotated-key";
        Keystore::store_credential(&db, provider_id, rotated).expect("store rotated");
        let loaded_rotated = Keystore::load_credential(&db, provider_id).expect("load rotated");
        assert_eq!(loaded_rotated.as_deref(), Some(rotated));

        Keystore::clear_credential(&db, provider_id).expect("clear");
        assert_eq!(
            Keystore::load_credential(&db, provider_id).expect("load after clear"),
            None,
            "credential should be gone after clear"
        );
    }

    #[test]
    fn decrypt_with_tampered_ciphertext_fails() {
        let plaintext = "sk-tamper-test";
        let (mut ciphertext, nonce) = Keystore::encrypt(plaintext).expect("encrypt");
        // Flip a byte to break the GCM authentication tag.
        ciphertext[0] ^= 0xff;
        let result = Keystore::decrypt(&ciphertext, &nonce);
        assert!(
            result.is_err(),
            "tampered ciphertext must fail authentication"
        );
    }
}
