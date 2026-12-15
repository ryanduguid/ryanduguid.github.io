// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

//! Credential storage for Search Console OAuth tokens.
//!
//! Matches Python `keyring`'s `WinVaultKeyring` record layout on Windows
//! (`CRED_TYPE_GENERIC`, `CRED_PERSIST_LOCAL_MACHINE`, target `service` with
//! `{account}@{service}` collision fallback, UTF-16LE `CredentialBlob`) and
//! fails closed on unsupported platforms unless an in-memory test store is injected.

use std::collections::HashMap;
use std::sync::Mutex;

pub const KEYRING_SERVICE: &str = "duguid-search-console";
pub const KEYRING_ACCOUNT: &str = super::PROPERTY;

#[cfg(not(windows))]
const NON_WINDOWS_ERR: &str =
    "Search Console credential storage requires Windows Credential Manager";

pub trait CredentialStore {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, service: &str, account: &str) -> Result<bool, String>;
}

pub struct DefaultCredentialStore;

impl CredentialStore for DefaultCredentialStore {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        #[cfg(windows)]
        {
            WinVaultStore::new(win_cred::SystemWinCred).get(service, account)
        }
        #[cfg(not(windows))]
        {
            let _ = (service, account);
            Err(NON_WINDOWS_ERR.into())
        }
    }

    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        #[cfg(windows)]
        {
            WinVaultStore::new(win_cred::SystemWinCred).set(service, account, secret)
        }
        #[cfg(not(windows))]
        {
            let _ = (service, account, secret);
            Err(NON_WINDOWS_ERR.into())
        }
    }

    fn delete(&self, service: &str, account: &str) -> Result<bool, String> {
        #[cfg(windows)]
        {
            WinVaultStore::new(win_cred::SystemWinCred).delete(service, account)
        }
        #[cfg(not(windows))]
        {
            let _ = (service, account);
            Err(NON_WINDOWS_ERR.into())
        }
    }
}

/// In-memory credential store used by offline self-tests and unit tests.
#[derive(Default)]
pub struct MemoryCredentialStore {
    entries: Mutex<HashMap<(String, String), String>>,
}

impl MemoryCredentialStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl CredentialStore for MemoryCredentialStore {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        let guard = self
            .entries
            .lock()
            .expect("credential store mutex not poisoned");
        Ok(guard
            .get(&(service.to_owned(), account.to_owned()))
            .cloned())
    }

    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        let mut guard = self
            .entries
            .lock()
            .expect("credential store mutex not poisoned");
        guard.insert((service.to_owned(), account.to_owned()), secret.to_owned());
        Ok(())
    }

    fn delete(&self, service: &str, account: &str) -> Result<bool, String> {
        let mut guard = self
            .entries
            .lock()
            .expect("credential store mutex not poisoned");
        Ok(guard
            .remove(&(service.to_owned(), account.to_owned()))
            .is_some())
    }
}

pub fn encode_utf16_le(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

pub fn decode_credential_blob(bytes: &[u8]) -> Result<String, String> {
    if bytes.len().is_multiple_of(2) {
        let units: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&pair| u16::from_le_bytes(pair))
            .collect();
        if let Ok(text) = String::from_utf16(&units) {
            return Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).to_owned());
        }
    }
    std::str::from_utf8(bytes).map(str::to_owned).map_err(|_| {
        "The stored Search Console credential is invalid. Run logout, then auth.".into()
    })
}

#[cfg(any(windows, test))]
pub(crate) trait WinCredApi {
    fn read_target(&self, target: &str) -> Result<Option<(String, Vec<u8>)>, String>;
    fn write_target(&self, target: &str, user: &str, blob: &[u8]) -> Result<(), String>;
    fn delete_target(&self, target: &str) -> Result<bool, String>;
}

#[cfg(any(windows, test))]
pub(crate) struct WinVaultStore<A> {
    api: A,
}

#[cfg(any(windows, test))]
impl<A: WinCredApi> WinVaultStore<A> {
    pub(crate) fn new(api: A) -> Self {
        Self { api }
    }
}

#[cfg(any(windows, test))]
impl<A: WinCredApi> CredentialStore for WinVaultStore<A> {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        if let Some((user, blob)) = self.api.read_target(service)?
            && user == account
        {
            return decode_credential_blob(&blob).map(Some);
        }
        let compound = format!("{account}@{service}");
        match self.api.read_target(&compound)? {
            Some((_, blob)) => decode_credential_blob(&blob).map(Some),
            None => Ok(None),
        }
    }

    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        let blob = encode_utf16_le(secret);
        // WinCred limits CREDENTIALW.CredentialBlobSize to 5 * 512 bytes.
        if blob.len() > 5 * 512 {
            return Err("Credential exceeds the Windows Credential Manager limit".into());
        }
        // Like keyring, keep whatever the primary target held under its compound name.
        if let Some((existing_user, existing_blob)) = self.api.read_target(service)? {
            let compound = format!("{existing_user}@{service}");
            self.api
                .write_target(&compound, &existing_user, &existing_blob)?;
        }
        self.api.write_target(service, account, &blob)
    }

    fn delete(&self, service: &str, account: &str) -> Result<bool, String> {
        let compound = format!("{account}@{service}");
        let mut deleted = false;
        for target in [service, compound.as_str()] {
            if let Some((user, _)) = self.api.read_target(target)?
                && user == account
                && self.api.delete_target(target)?
            {
                deleted = true;
            }
        }
        Ok(deleted)
    }
}

#[cfg(windows)]
mod win_cred {
    use super::WinCredApi;
    use std::ptr;
    use windows_sys::Win32::Foundation::{ERROR_NOT_FOUND, FILETIME, GetLastError};
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    };

    pub(crate) struct SystemWinCred;

    /// Owns a non-null credential record pointer returned by a successful `CredReadW`.
    struct CredGuard(*mut CREDENTIALW);

    impl Drop for CredGuard {
        fn drop(&mut self) {
            // SAFETY: `self.0` was allocated by `CredReadW` and has not been freed.
            // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage -- audited Win32 Credential Manager FFI; see SAFETY above
            unsafe { CredFree(self.0.cast()) };
        }
    }

    fn to_wide(value: &str, label: &str) -> Result<Vec<u16>, String> {
        if value.contains('\0') {
            return Err(format!("invalid null character in credential {label}"));
        }
        Ok(value.encode_utf16().chain(std::iter::once(0)).collect())
    }

    pub(super) fn decode_wide_units(units: &[u16]) -> Result<String, String> {
        String::from_utf16(units)
            .map_err(|_| "The stored Search Console credential has an invalid account name.".into())
    }

    impl WinCredApi for SystemWinCred {
        fn read_target(&self, target: &str) -> Result<Option<(String, Vec<u8>)>, String> {
            let target_w = to_wide(target, "target")?;
            // SAFETY: `target_w` is NUL-terminated UTF-16; `guard` frees any non-null record,
            // and `UserName` / `CredentialBlob` slices are copied before `guard` drops.
            // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage -- audited Win32 Credential Manager FFI; see SAFETY above
            let (user_units, blob) = unsafe {
                let mut raw: *mut CREDENTIALW = ptr::null_mut();
                if CredReadW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) == 0 {
                    let err = GetLastError();
                    if err == ERROR_NOT_FOUND {
                        return Ok(None);
                    }
                    return Err(format!(
                        "Windows Credential Manager read failed (Win32 error {err})"
                    ));
                }
                let guard = CredGuard(raw);
                let cred = &*guard.0;
                let user_units = if cred.UserName.is_null() {
                    Vec::new() // LCOV_EXCL_LINE: Win32 CredReadW sets UserName when written
                } else {
                    let mut len = 0usize;
                    while *cred.UserName.add(len) != 0 {
                        len += 1;
                    }
                    std::slice::from_raw_parts(cred.UserName, len).to_vec()
                };
                let blob = if cred.CredentialBlob.is_null() || cred.CredentialBlobSize == 0 {
                    Vec::new()
                } else {
                    std::slice::from_raw_parts(
                        cred.CredentialBlob,
                        cred.CredentialBlobSize as usize,
                    )
                    .to_vec()
                };
                drop(guard);
                (user_units, blob)
            };
            Ok(Some((decode_wide_units(&user_units)?, blob)))
        }

        fn write_target(&self, target: &str, user: &str, blob: &[u8]) -> Result<(), String> {
            let mut target_w = to_wide(target, "target")?;
            let mut user_w = to_wide(user, "account")?;
            let mut comment_w = to_wide("Stored by site-tools search_console", "comment")?;
            let mut blob_buf = blob.to_vec();
            let blob_len = u32::try_from(blob_buf.len())
                .map_err(|_| "Search Console credential payload exceeds Win32 limit".to_owned())?; // LCOV_EXCL_LINE: 4 GiB payload cannot be allocated in unit tests
            let cred = CREDENTIALW {
                Flags: 0,
                Type: CRED_TYPE_GENERIC,
                TargetName: target_w.as_mut_ptr(),
                Comment: comment_w.as_mut_ptr(),
                LastWritten: FILETIME {
                    dwLowDateTime: 0,
                    dwHighDateTime: 0,
                },
                CredentialBlobSize: blob_len,
                CredentialBlob: if blob_buf.is_empty() {
                    ptr::null_mut()
                } else {
                    blob_buf.as_mut_ptr()
                },
                Persist: CRED_PERSIST_LOCAL_MACHINE,
                AttributeCount: 0,
                Attributes: ptr::null_mut(),
                TargetAlias: ptr::null_mut(),
                UserName: user_w.as_mut_ptr(),
            };
            // SAFETY: all pointers inside `cred` live across `CredWriteW` and `GetLastError` reads its thread error.
            // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage -- audited Win32 Credential Manager FFI; see SAFETY above
            let err = unsafe {
                if CredWriteW(&cred, 0) == 0 {
                    Some(GetLastError())
                } else {
                    None
                }
            };
            if let Some(code) = err {
                return Err(format!(
                    "Windows Credential Manager write failed (Win32 error {code})"
                ));
            }
            Ok(())
        }

        fn delete_target(&self, target: &str) -> Result<bool, String> {
            let target_w = to_wide(target, "target")?;
            // SAFETY: `target_w` is NUL-terminated UTF-16 and `GetLastError` reads `CredDeleteW`'s result.
            // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage -- audited Win32 Credential Manager FFI; see SAFETY above
            let err = unsafe {
                if CredDeleteW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0) == 0 {
                    Some(GetLastError())
                } else {
                    None
                }
            };
            match err {
                None => Ok(true),
                Some(ERROR_NOT_FOUND) => Ok(false),
                Some(code) => Err(format!(
                    "Windows Credential Manager delete failed (Win32 error {code})"
                )),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct FakeWinCred {
        records: RefCell<HashMap<String, (String, Vec<u8>)>>,
        fail_read: Option<String>,
        fail_write: Option<String>,
        fail_delete: Option<String>,
    }

    impl WinCredApi for FakeWinCred {
        fn read_target(&self, target: &str) -> Result<Option<(String, Vec<u8>)>, String> {
            if let Some(err) = &self.fail_read {
                return Err(err.clone());
            }
            Ok(self.records.borrow().get(target).cloned())
        }

        fn write_target(&self, target: &str, user: &str, blob: &[u8]) -> Result<(), String> {
            if let Some(err) = &self.fail_write {
                return Err(err.clone());
            }
            self.records
                .borrow_mut()
                .insert(target.to_owned(), (user.to_owned(), blob.to_vec()));
            Ok(())
        }

        fn delete_target(&self, target: &str) -> Result<bool, String> {
            if let Some(err) = &self.fail_delete {
                return Err(err.clone());
            }
            Ok(self.records.borrow_mut().remove(target).is_some())
        }
    }

    #[test]
    fn oversize_utf16_is_rejected_before_writing_a_backup() {
        let store = WinVaultStore::new(FakeWinCred::default());
        let limit = "a".repeat(1280);
        store.set("service", "user", &limit).unwrap();
        assert!(
            store
                .set("service", "user", &(limit.clone() + "a"))
                .unwrap_err()
                .contains("limit")
        );
        assert_eq!(store.api.records.borrow().len(), 1);
        assert_eq!(store.get("service", "user").unwrap(), Some(limit));
    }

    #[test]
    fn utf16_le_and_utf8_blob_decoding_match_winvault() {
        let text = "{\"token\":\"abc\"}";
        let encoded = encode_utf16_le(text);
        assert_eq!(decode_credential_blob(&encoded).unwrap(), text);

        let mut with_bom = vec![0xff, 0xfe];
        with_bom.extend_from_slice(&encoded);
        assert_eq!(decode_credential_blob(&with_bom).unwrap(), text);

        assert_eq!(decode_credential_blob(text.as_bytes()).unwrap(), text);
        // Odd length and unpaired UTF-16 surrogate fall back to UTF-8 (which fails) -> invalid error.
        assert!(
            decode_credential_blob(&[0xff])
                .unwrap_err()
                .contains("credential is invalid")
        );
        assert!(
            decode_credential_blob(&[0x00, 0xd8])
                .unwrap_err()
                .contains("credential is invalid")
        );
    }

    #[test]
    fn winvault_store_handles_collisions_compound_targets_and_errors() {
        let store = WinVaultStore::new(FakeWinCred::default());
        assert_eq!(store.get(KEYRING_SERVICE, KEYRING_ACCOUNT).unwrap(), None);
        assert!(!store.delete(KEYRING_SERVICE, KEYRING_ACCOUNT).unwrap());

        store
            .set(KEYRING_SERVICE, "other-account", "other-secret")
            .unwrap();
        store
            .set(KEYRING_SERVICE, KEYRING_ACCOUNT, "our-secret")
            .unwrap();
        assert_eq!(
            store.get(KEYRING_SERVICE, "other-account").unwrap(),
            Some("other-secret".into())
        );
        assert_eq!(
            store.get(KEYRING_SERVICE, KEYRING_ACCOUNT).unwrap(),
            Some("our-secret".into())
        );

        assert!(store.delete(KEYRING_SERVICE, KEYRING_ACCOUNT).unwrap());
        assert_eq!(store.get(KEYRING_SERVICE, KEYRING_ACCOUNT).unwrap(), None);
        assert_eq!(
            store.get(KEYRING_SERVICE, "other-account").unwrap(),
            Some("other-secret".into())
        );
        assert!(store.delete(KEYRING_SERVICE, "other-account").unwrap());
    }

    #[test]
    fn winvault_store_skips_and_preserves_an_empty_username_primary() {
        let mut records = HashMap::new();
        records.insert(
            "svc".to_owned(),
            (String::new(), encode_utf16_le("foreign")),
        );
        records.insert(
            "acct@svc".to_owned(),
            ("acct".to_owned(), encode_utf16_le("ours")),
        );
        let store = WinVaultStore::new(FakeWinCred {
            records: RefCell::new(records),
            ..Default::default()
        });
        assert_eq!(store.get("svc", "acct").unwrap(), Some("ours".into()));
        store.set("svc", "acct", "new").unwrap();
        assert_eq!(store.get("svc", "").unwrap(), Some("foreign".into()));
        assert_eq!(store.get("svc", "acct").unwrap(), Some("new".into()));
        assert!(store.delete("svc", "acct").unwrap());
        assert_eq!(store.get("svc", "acct").unwrap(), None);
    }

    #[test]
    fn winvault_store_propagates_api_errors() {
        let read_err = WinVaultStore::new(FakeWinCred {
            fail_read: Some("permission denied".into()),
            ..Default::default()
        });
        assert!(read_err.get("svc", "acct").is_err());

        let write_err = WinVaultStore::new(FakeWinCred {
            fail_write: Some("vault locked".into()),
            ..Default::default()
        });
        assert!(write_err.set("svc", "acct", "val").is_err());

        let mut records = HashMap::new();
        records.insert("svc".to_owned(), ("acct".to_owned(), encode_utf16_le("v")));
        let del_err = WinVaultStore::new(FakeWinCred {
            records: RefCell::new(records),
            fail_delete: Some("cannot delete".into()),
            ..Default::default()
        });
        assert!(del_err.delete("svc", "acct").is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn default_store_fails_closed_outside_windows() {
        let store = DefaultCredentialStore;
        assert!(store.get("svc", "acct").unwrap_err().contains("Windows"));
        assert!(
            store
                .set("svc", "acct", "secret")
                .unwrap_err()
                .contains("Windows")
        );
        assert!(store.delete("svc", "acct").unwrap_err().contains("Windows"));
    }

    #[cfg(windows)]
    #[test]
    fn system_winvault_roundtrip_uses_ephemeral_synthetic_target() {
        let service = format!("duguid-sc-test-{}", std::process::id());
        let account = "sc-domain:test.example.invalid";
        struct Cleanup<'a>(&'a str, &'a str);
        impl Drop for Cleanup<'_> {
            fn drop(&mut self) {
                let _ = DefaultCredentialStore.delete(self.0, self.1);
            }
        }
        let _cleanup = Cleanup(&service, account);

        assert_eq!(DefaultCredentialStore.get(&service, account).unwrap(), None);
        assert!(!DefaultCredentialStore.delete(&service, account).unwrap());
        let payload = "{\"fabricated\":\"value\"}";
        DefaultCredentialStore
            .set(&service, account, payload)
            .unwrap();
        assert_eq!(
            DefaultCredentialStore.get(&service, account).unwrap(),
            Some(payload.into())
        );
        assert!(DefaultCredentialStore.delete(&service, account).unwrap());
        assert_eq!(DefaultCredentialStore.get(&service, account).unwrap(), None);

        // Empty target triggers Win32 ERROR_INVALID_PARAMETER across read, write and delete.
        assert!(DefaultCredentialStore.get("", account).is_err());
        assert!(
            win_cred::SystemWinCred
                .write_target("", account, b"x")
                .is_err()
        );
        assert!(
            !win_cred::SystemWinCred
                .delete_target("duguid-sc-missing-target-for-test")
                .unwrap()
        );
        assert!(win_cred::SystemWinCred.delete_target("").is_err());
        assert!(DefaultCredentialStore.delete("svc\0bad", account).is_err());

        // Exercise empty-blob write/read and wide-unit decoding cleanly.
        DefaultCredentialStore.set(&service, account, "").unwrap();
        assert_eq!(
            DefaultCredentialStore.get(&service, account).unwrap(),
            Some(String::new())
        );
        assert_eq!(win_cred::decode_wide_units(&[]).unwrap(), "");
        assert!(win_cred::decode_wide_units(&[0xd800u16]).is_err());
    }
}
