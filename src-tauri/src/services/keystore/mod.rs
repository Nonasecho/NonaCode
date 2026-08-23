//! Encrypted API-key storage for LLM providers (Task 5.3.1).
//!
//! Keys are encrypted with AES-256-GCM using a machine-bound key derived from
//! hostname + username + a fixed salt via SHA-256. This is NOT secure against
//! a local attacker with the same machine, but prevents casual plaintext
//! exposure in the DB file.

use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use anyhow::Result;
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};

pub struct Keystore;

impl Keystore {
    /// Encrypt a plaintext API key. Returns `(ciphertext, nonce)`.
    pub fn encrypt(plaintext: &str) -> Result<(Vec<u8>, Vec<u8>)> {
        let key = derive_machine_key();
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let nonce_bytes = generate_nonce();
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_bytes())
            .map_err(|e| anyhow::anyhow!("encryption failed: {e}"))?;
        Ok((ciphertext, nonce_bytes))
    }

    /// Decrypt a `ciphertext` + `nonce` pair back to plaintext.
    #[allow(dead_code)]
    pub fn decrypt(ciphertext: &[u8], nonce: &[u8]) -> Result<String> {
        let key = derive_machine_key();
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let nonce = Nonce::from_slice(nonce);
        let plaintext = cipher
            .decrypt(nonce, ciphertext)
            .map_err(|e| anyhow::anyhow!("decryption failed: {e}"))?;
        Ok(String::from_utf8(plaintext)?)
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
        db.with_config(|conn| {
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

/// Derive a 256-bit key from machine identity. A determined local attacker on
/// the same machine can reconstruct this; it only defeats offline DB theft.
fn derive_machine_key() -> [u8; 32] {
    let mut hasher = Sha256::new();
    if let Ok(hostname) = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")) {
        hasher.update(hostname.as_bytes());
    }
    if let Ok(user) = std::env::var("USERNAME").or_else(|_| std::env::var("USER")) {
        hasher.update(user.as_bytes());
    }
    // Fixed application salt; rotates the derived key away from a raw machine
    // identity hash without adding per-install entropy.
    hasher.update(b"nonacode-provider-keystore-v1");
    let result = hasher.finalize();
    let mut key = [0u8; 32];
    key.copy_from_slice(&result);
    key
}

/// Generate a random 12-byte nonce for AES-GCM.
fn generate_nonce() -> Vec<u8> {
    let mut nonce = vec![0u8; 12];
    OsRng.fill_bytes(&mut nonce);
    nonce
}

#[cfg(test)]
mod tests {
    use super::Keystore;
    use crate::db::AppDatabase;
    use std::path::PathBuf;

    #[test]
    fn encrypt_decrypt_round_trip() {
        let plaintext = "sk-ant-api03-secret-key-12345";
        let (ciphertext, nonce) = Keystore::encrypt(plaintext).expect("encrypt");
        assert_ne!(ciphertext, plaintext.as_bytes());
        assert_eq!(nonce.len(), 12);
        let recovered = Keystore::decrypt(&ciphertext, &nonce).expect("decrypt");
        assert_eq!(recovered, plaintext);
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
