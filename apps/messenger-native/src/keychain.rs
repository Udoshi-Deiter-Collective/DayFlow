//! Keeping secrets that outlive the window.
//!
//! Elsewhere a secret is an item of the system keyring. On macOS an item belongs to
//! the build that made it: any other build is asked for the login password when it
//! reads the item, and a write reads first. Tokens are renewed every few minutes, so
//! that asked again and again. There the keychain holds one key that is made once and
//! never changed, and the secrets are files sealed with it: one read at each launch.

/// One secret, named as its keyring item is.
pub struct Slot {
    service: &'static str,
    account: String,
}

impl Slot {
    pub fn new(service: &'static str, account: &str) -> Self {
        Self {
            service,
            account: account.to_owned(),
        }
    }

    fn entry(&self) -> Option<keyring::Entry> {
        keyring::Entry::new(self.service, &self.account).ok()
    }

    /// The item of the system keyring. `Err`: there is no keyring to read.
    fn item(&self) -> Result<Option<String>, ()> {
        match self.entry().ok_or(())?.get_password() {
            Ok(found) => Ok(Some(found)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
impl Slot {
    /// `Err`: there is no keyring to keep anything in.
    pub fn get(&self) -> Result<Option<String>, ()> {
        self.item()
    }

    pub fn set(&self, value: &str) -> bool {
        self.entry().is_some_and(|e| e.set_password(value).is_ok())
    }

    pub fn delete(&self) {
        if let Some(entry) = self.entry() {
            let _ = entry.delete_credential();
        }
    }
}

#[cfg(target_os = "macos")]
impl Slot {
    fn name(&self) -> String {
        format!("{}\n{}", self.service, self.account)
    }

    /// `Err`: there is no keychain to keep anything in.
    pub fn get(&self) -> Result<Option<String>, ()> {
        let key = vault::key().ok_or(())?;
        let path = vault::path(&self.name()).ok_or(())?;
        match std::fs::read(&path) {
            Ok(sealed) => Ok(vault::open(&key, &self.name(), &sealed)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                // What a build of before kept as an item of its own, asked for once.
                match self.item() {
                    Ok(Some(found)) if self.set(&found) => Ok(Some(found)),
                    Ok(Some(found)) => Ok(Some(found)),
                    _ => {
                        self.delete();
                        Ok(None)
                    }
                }
            }
            Err(_) => Err(()),
        }
    }

    pub fn set(&self, value: &str) -> bool {
        let (Some(key), Some(path)) = (vault::key(), vault::path(&self.name())) else {
            return false;
        };
        vault::seal(&key, &self.name(), value).is_some_and(|sealed| vault::write(&path, &sealed))
    }

    /// Left empty and not removed: an item of before is then not asked for again.
    pub fn delete(&self) {
        if let Some(path) = vault::path(&self.name()) {
            vault::write(&path, &[]);
        }
    }
}

#[cfg(target_os = "macos")]
mod vault {
    use chacha20poly1305::aead::{Aead, KeyInit, Payload};
    use chacha20poly1305::{XChaCha20Poly1305, XNonce};
    use rand::RngCore;
    use sha2::{Digest, Sha256};
    use std::path::{Path, PathBuf};
    use std::sync::OnceLock;

    const SERVICE: &str = "my.dayflow.messenger.vault";
    const ACCOUNT: &str = "key";
    const NONCE: usize = 24;

    pub type Key = [u8; 32];

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn unhex(text: &str) -> Option<Key> {
        let mut key = [0u8; 32];
        if text.len() != 64 || !text.is_ascii() {
            return None;
        }
        for (i, byte) in key.iter_mut().enumerate() {
            *byte = u8::from_str_radix(&text[2 * i..2 * i + 2], 16).ok()?;
        }
        Some(key)
    }

    /// Read from the keychain once in the life of the process.
    pub fn key() -> Option<Key> {
        static KEY: OnceLock<Option<Key>> = OnceLock::new();
        *KEY.get_or_init(|| {
            let entry = keyring::Entry::new(SERVICE, ACCOUNT).ok()?;
            match entry.get_password() {
                Ok(found) => {
                    if let Some(key) = unhex(&found) {
                        return Some(key);
                    }
                }
                Err(keyring::Error::NoEntry) => {}
                Err(_) => return None,
            }
            let mut key = [0u8; 32];
            rand::rngs::OsRng.fill_bytes(&mut key);
            entry.set_password(&hex(&key)).ok()?;
            Some(key)
        })
    }

    pub fn path(name: &str) -> Option<PathBuf> {
        Some(
            dirs::data_local_dir()?
                .join("dayflow-native")
                .join("vault")
                .join(hex(&Sha256::digest(name.as_bytes()))),
        )
    }

    pub fn seal(key: &Key, name: &str, value: &str) -> Option<Vec<u8>> {
        let mut nonce = [0u8; NONCE];
        rand::rngs::OsRng.fill_bytes(&mut nonce);
        let sealed = XChaCha20Poly1305::new(key.into())
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: value.as_bytes(),
                    aad: name.as_bytes(),
                },
            )
            .ok()?;
        Some([nonce.as_slice(), &sealed].concat())
    }

    /// `None` as well for what was left empty, or sealed with another key.
    pub fn open(key: &Key, name: &str, sealed: &[u8]) -> Option<String> {
        if sealed.len() <= NONCE {
            return None;
        }
        let (nonce, msg) = sealed.split_at(NONCE);
        let value = XChaCha20Poly1305::new(key.into())
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg,
                    aad: name.as_bytes(),
                },
            )
            .ok()?;
        String::from_utf8(value).ok()
    }

    /// Whole or not at all: a secret half written opens nothing.
    pub fn write(path: &Path, sealed: &[u8]) -> bool {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let Some(dir) = path.parent() else {
            return false;
        };
        if std::fs::create_dir_all(dir).is_err() {
            return false;
        }
        let partial = path.with_extension("partial");
        let written = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&partial)
            .and_then(|mut file| {
                file.write_all(sealed)?;
                file.sync_all()
            });
        written.is_ok() && std::fs::rename(&partial, path).is_ok()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn opens_what_it_sealed_and_nothing_else() {
            let (key, other) = ([7u8; 32], [8u8; 32]);
            let sealed = seal(&key, "service\naccount", "secret").unwrap();
            assert!(!sealed.windows(6).any(|w| w == b"secret"));
            assert_eq!(
                open(&key, "service\naccount", &sealed).as_deref(),
                Some("secret")
            );
            assert_eq!(open(&other, "service\naccount", &sealed), None);
            assert_eq!(open(&key, "service\nanother", &sealed), None);
            assert_eq!(open(&key, "service\naccount", &[]), None);
            assert_ne!(sealed, seal(&key, "service\naccount", "secret").unwrap());
        }

        #[test]
        fn writes_a_file_whole_and_private() {
            use std::os::unix::fs::PermissionsExt;
            let dir = std::env::temp_dir().join(format!("dayflow-vault-{}", uuid::Uuid::new_v4()));
            let path = dir.join("slot");
            assert!(write(&path, b"first"));
            assert!(write(&path, b"second"));
            assert_eq!(std::fs::read(&path).unwrap(), b"second");
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert!(!path.with_extension("partial").exists());
            std::fs::remove_dir_all(dir).unwrap();
        }

        #[test]
        fn reads_a_key_as_it_wrote_it() {
            let key: Key = std::array::from_fn(|i| i as u8 * 7);
            assert_eq!(unhex(&hex(&key)), Some(key));
            assert_eq!(unhex("zz"), None);
        }
    }
}
