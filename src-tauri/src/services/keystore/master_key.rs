//! Master-key resolution for the provider credential keystore.
//!
//! The master key is a random 256-bit secret. It lives in the OS credential
//! store when one is linked for the target (Windows Credential Manager, which is
//! DPAPI-backed and scoped to the logged-in account); the first use creates it
//! and every later use reads it back.
//!
//! When no store is usable — a target without an adapter, or a store the process
//! cannot reach, such as a headless CI account — the key falls back to the
//! historical machine-bound derivation. `resolve` reports which of the two it
//! used so the caller can apply the legacy read path.

use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use anyhow::{anyhow, Result};
use sha2::{Digest, Sha256};

/// AES-256 key length in bytes.
pub const MASTER_KEY_LEN: usize = 32;

/// AES-GCM nonce length in bytes.
pub const NONCE_LEN: usize = 12;

/// The 256-bit AES-GCM master key.
pub type MasterKey = [u8; MASTER_KEY_LEN];

/// Where the active master key came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MasterKeySource {
    /// Read from, or created in, the OS credential store.
    OsCredentialStore,
    /// Derived from the machine identity because no OS store was usable.
    MachineBound,
}

/// The active master key and its provenance.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResolvedMasterKey {
    pub key: MasterKey,
    pub source: MasterKeySource,
}

/// Resolves the active master key, preferring the OS credential store.
///
/// Serialized process-wide because the first call *creates* the key: without this
/// two threads starting at once would each generate one and the loser's
/// ciphertext would be unreadable. A second process is handled in the create path,
/// which re-reads the stored value so whoever wrote last is authoritative.
pub fn resolve() -> ResolvedMasterKey {
    let _guard = resolve_lock();
    match os_credential_store_key() {
        Ok(key) => ResolvedMasterKey {
            key,
            source: MasterKeySource::OsCredentialStore,
        },
        Err(error) => {
            tracing::debug!(%error, "falling back to the machine-bound keystore key");
            ResolvedMasterKey {
                key: machine_bound_key(),
                source: MasterKeySource::MachineBound,
            }
        }
    }
}

fn resolve_lock() -> std::sync::MutexGuard<'static, ()> {
    use std::sync::{Mutex, OnceLock};

    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Derive a 256-bit key from machine identity.
///
/// This is the historical scheme and it is deliberately still here: it is the
/// fallback when the OS credential store is unusable, and it is how credentials
/// written by earlier versions were encrypted, so those rows have to stay
/// readable. A determined local attacker running as the same user can
/// reconstruct this key; it only defeats offline DB theft.
pub fn machine_bound_key() -> MasterKey {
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
    let mut key = [0u8; MASTER_KEY_LEN];
    key.copy_from_slice(&result);
    key
}

/// Encrypt `plaintext` with `key`. Returns `(ciphertext, nonce)`.
pub fn encrypt_with(key: &MasterKey, plaintext: &str) -> Result<(Vec<u8>, Vec<u8>)> {
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce_bytes = generate_nonce();
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|error| anyhow!("encryption failed: {error}"))?;
    Ok((ciphertext, nonce_bytes))
}

/// Decrypt `ciphertext` + `nonce` with `key`.
pub fn decrypt_with(key: &MasterKey, ciphertext: &[u8], nonce: &[u8]) -> Result<String> {
    // `Nonce::from_slice` panics on a wrong-length slice, and `nonce` comes from
    // the database, so validate before handing it to the cipher.
    if nonce.len() != NONCE_LEN {
        return Err(anyhow!(
            "decryption failed: nonce must be {NONCE_LEN} bytes, got {}",
            nonce.len()
        ));
    }
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let plaintext = cipher
        .decrypt(Nonce::from_slice(nonce), ciphertext)
        .map_err(|error| anyhow!("decryption failed: {error}"))?;
    Ok(String::from_utf8(plaintext)?)
}

/// Generate a random 12-byte nonce for AES-GCM.
fn generate_nonce() -> Vec<u8> {
    let mut nonce = vec![0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    nonce
}

/// Generate a fresh random master key.
fn random_key() -> MasterKey {
    let mut key = [0u8; MASTER_KEY_LEN];
    OsRng.fill_bytes(&mut key);
    key
}

/// Credential-store coordinates of the master key.
#[cfg(target_os = "windows")]
const CREDENTIAL_SERVICE: &str = "nonacode";
#[cfg(target_os = "windows")]
const CREDENTIAL_ACCOUNT: &str = "keystore.master-key";

/// Reads the master key from the OS credential store, creating it on first use.
///
/// The stored value is the key in base64. A value we cannot decode as a key is
/// reported as an error rather than overwritten: `resolve` then falls back to the
/// machine-bound key, which keeps whatever was already encrypted readable
/// instead of destroying it on a guess.
#[cfg(target_os = "windows")]
pub fn os_credential_store_key() -> Result<MasterKey> {
    os_credential_store_key_for(CREDENTIAL_SERVICE, CREDENTIAL_ACCOUNT)
}

/// No OS credential store adapter is linked for this target.
#[cfg(not(target_os = "windows"))]
pub fn os_credential_store_key() -> Result<MasterKey> {
    Err(anyhow!(
        "no OS credential store adapter is linked for this target"
    ))
}

#[cfg(target_os = "windows")]
fn os_credential_store_key_for(service: &str, account: &str) -> Result<MasterKey> {
    install_windows_store()?;
    let entry = keyring_core::Entry::new(service, account)
        .map_err(|error| anyhow!("OS credential store entry {service}/{account} is unusable: {error}"))?;
    match entry.get_password() {
        Ok(stored) => decode_stored_key(&stored),
        Err(keyring_core::Error::NoEntry) => {
            let key = random_key();
            entry
                .set_password(&encode_stored_key(&key))
                .map_err(|error| anyhow!("failed to create the master key in the OS credential store: {error}"))?;
            // Another process may have created the key between our read and our
            // write. Read back so every caller settles on the stored key instead
            // of on whichever random value it happened to generate.
            match entry.get_password() {
                Ok(stored) => decode_stored_key(&stored),
                Err(_) => Ok(key),
            }
        }
        Err(error) => Err(anyhow!("OS credential store read failed: {error}")),
    }
}

/// Installs the Windows credential store as the process default, once.
#[cfg(target_os = "windows")]
fn install_windows_store() -> Result<()> {
    use std::sync::OnceLock;

    static INSTALLED: OnceLock<std::result::Result<(), String>> = OnceLock::new();
    let installed = INSTALLED.get_or_init(|| {
        windows_native_keyring_store::Store::new()
            .map(|store| keyring_core::set_default_store(store))
            .map_err(|error| error.to_string())
    });
    installed
        .clone()
        .map_err(|error| anyhow!("OS credential store unavailable: {error}"))
}

#[cfg(target_os = "windows")]
fn encode_stored_key(key: &MasterKey) -> String {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine as _;

    STANDARD.encode(key)
}

#[cfg(target_os = "windows")]
fn decode_stored_key(stored: &str) -> Result<MasterKey> {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine as _;

    let bytes = STANDARD
        .decode(stored.trim())
        .map_err(|error| anyhow!("stored master key is not valid base64: {error}"))?;
    let key: MasterKey = bytes
        .try_into()
        .map_err(|_| anyhow!("stored master key must be {MASTER_KEY_LEN} bytes"))?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn machine_bound_key_is_stable_and_has_the_aes_key_length() {
        let first = machine_bound_key();
        let second = machine_bound_key();
        assert_eq!(first.len(), MASTER_KEY_LEN);
        assert_eq!(first, second, "the derivation must be reproducible");
    }

    #[test]
    fn canonical_key_separates_encrypt_and_decrypt() {
        let key = random_key();
        let (ciphertext, nonce) = encrypt_with(&key, "sk-round-trip").expect("encrypt");
        assert_ne!(ciphertext, b"sk-round-trip");
        assert_eq!(nonce.len(), NONCE_LEN);
        assert_eq!(
            decrypt_with(&key, &ciphertext, &nonce).expect("decrypt"),
            "sk-round-trip"
        );
    }

    #[test]
    fn a_different_key_cannot_decrypt() {
        let (ciphertext, nonce) = encrypt_with(&random_key(), "sk-secret").expect("encrypt");
        assert!(
            decrypt_with(&machine_bound_key(), &ciphertext, &nonce).is_err(),
            "ciphertext must only decrypt under the key that produced it"
        );
    }

    #[test]
    fn a_wrong_length_nonce_is_rejected_instead_of_panicking() {
        let key = machine_bound_key();
        let (ciphertext, _) = encrypt_with(&key, "sk-secret").expect("encrypt");
        let error = decrypt_with(&key, &ciphertext, &[0u8; 11]).expect_err("short nonce");
        assert!(
            error.to_string().contains("nonce must be"),
            "unexpected error: {error}"
        );
    }

    #[test]
    fn resolve_reports_a_usable_key_and_its_source() {
        let resolved = resolve();
        assert_eq!(resolved.key.len(), MASTER_KEY_LEN);
        match os_credential_store_key() {
            Ok(stored) => {
                assert_eq!(resolved.source, MasterKeySource::OsCredentialStore);
                assert_eq!(resolved.key, stored);
            }
            Err(_) => assert_eq!(resolved.source, MasterKeySource::MachineBound),
        }
    }

    /// Exercises the real Windows credential store under a test-only account so
    /// the production key is never read or removed. A store the account cannot
    /// reach is reported as a skip rather than a failure: headless CI accounts
    /// legitimately have none.
    #[cfg(target_os = "windows")]
    #[test]
    fn windows_credential_store_round_trips_a_test_key() {
        let account = format!("{CREDENTIAL_ACCOUNT}.test-{}", std::process::id());
        if let Err(error) = install_windows_store() {
            eprintln!("skipping: {error}");
            return;
        }
        let entry = keyring_core::Entry::new(CREDENTIAL_SERVICE, &account).expect("test entry");
        let _ = entry.delete_credential();

        let key = os_credential_store_key_for(CREDENTIAL_SERVICE, &account).expect("create test key");
        let read_back =
            os_credential_store_key_for(CREDENTIAL_SERVICE, &account).expect("read test key");
        assert_eq!(key, read_back, "the store must persist the key");
        assert_ne!(key, machine_bound_key(), "a stored key is not derived");

        entry.delete_credential().expect("delete test key");
        assert!(
            entry.get_password().is_err(),
            "the test account must be cleaned up"
        );
    }
}
