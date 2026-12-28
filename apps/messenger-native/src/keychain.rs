//! Keeping a secret in the system keyring.

/// Keeps `value`, and on macOS makes the running build the owner of the item.
///
/// macOS ties a keychain item to the build that made it, and changing an item in
/// place reads it first. A build with another signature is then asked for the login
/// password at every write, and stays a stranger to the item. Deleting reads
/// nothing, and the item made afterwards belongs to this build.
pub fn replace(entry: &keyring::Entry, service: &str, account: &str, value: &str) -> bool {
    #[cfg(target_os = "macos")]
    {
        let _ = security_framework::passwords::delete_generic_password(service, account);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (service, account);
    // Twice: the item of before is gone, and what it held must not be lost.
    entry.set_password(value).is_ok() || entry.set_password(value).is_ok()
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn replaces_an_item_and_keeps_one() -> anyhow::Result<()> {
        let service = "my.dayflow.messenger.test";
        let account = uuid::Uuid::new_v4().to_string();
        let entry = keyring::Entry::new(service, &account)?;
        assert!(super::replace(&entry, service, &account, "first"));
        assert_eq!(entry.get_password()?, "first");
        assert!(super::replace(&entry, service, &account, "second"));
        assert_eq!(entry.get_password()?, "second");
        entry.delete_credential()?;
        assert!(matches!(entry.get_password(), Err(keyring::Error::NoEntry)));
        Ok(())
    }
}
