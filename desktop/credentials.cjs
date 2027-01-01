const crypto = require("node:crypto");
const fs = require("node:fs");

const METADATA_FILE = "settings/credential-store.json";
const MASTER_KEY_FILE = "private-secrets/master.key";
const VAULT_FILE = "private-secrets/vault.json";
const LOCKED_VAULT_FILE = "private-secrets/locked-vault.json";
const KEYCHAIN_VAULT_FILE = "private-secrets/keychain-vault.json";

const BACKENDS = ["encrypted_vault", "passphrase_vault", "macos_keychain"];

class CredentialError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function aesEncrypt(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  };
}

function aesDecrypt(key, payload) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(payload.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  const out = Buffer.concat([
    decipher.update(Buffer.from(payload.data, "base64")),
    decipher.final(),
  ]);
  return out.toString("utf8");
}

class CredentialService {
  constructor(store, safeStorage = null) {
    this.store = store;
    this.safeStorage = safeStorage;
    this.store.ensureDir("settings");
    this.store.ensureDir("private-secrets");
    this._passphraseKey = null;
  }

  selection() {
    const meta = this.store.readJson(METADATA_FILE, null);
    if (meta && BACKENDS.includes(meta.backend)) return meta;
    return { schema_version: 1, backend: "encrypted_vault" };
  }

  selectBackend(backend) {
    if (!BACKENDS.includes(backend)) {
      throw new CredentialError("invalid_configuration", "Unsupported credential backend.");
    }
    if (backend === "macos_keychain" && !this._keychainAvailable(true)) {
      throw new CredentialError(
        "credential_unavailable",
        "macOS Keychain encryption is unavailable in this session.",
      );
    }
    const next = { schema_version: 1, backend };
    this.store.writeJson(METADATA_FILE, next);
    return this.status(false);
  }

  _keychainAvailable(checkNow = false) {
    if (!this.safeStorage) return false;
    // Never invoke safeStorage.isEncryptionAvailable() eagerly on startup/status:
    // on macOS, Chromium OSCrypt immediately prompts Keychain (or "Keychain Not Found"
    // under isolated HOME directories). Only query OSCrypt when macos_keychain is actively used.
    if (!checkNow) return process.platform === "darwin";
    try {
      return Boolean(this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  _getOrCreateMasterKey() {
    if (this.store.exists(MASTER_KEY_FILE)) {
      const raw = this.store.readBytes(MASTER_KEY_FILE, 256);
      const buf = Buffer.from(raw.toString("utf8").trim(), "base64");
      if (buf.length === 32) return buf;
      throw new CredentialError(
        "credential_unavailable",
        "The credential vault master key is invalid.",
      );
    }
    for (const file of [VAULT_FILE, `${VAULT_FILE}.bak`]) {
      let stat;
      try {
        stat = fs.lstatSync(this.store.resolve(file));
      } catch (err) {
        if (err && err.code === "ENOENT") continue;
        throw err;
      }
      const doc =
        stat.isFile() && !stat.isSymbolicLink()
          ? this.store.readJson(file, null)
          : null;
      const vaultObject =
        doc !== null && typeof doc === "object" && !Array.isArray(doc);
      if (!vaultObject || Object.keys(doc.items || {}).length > 0) {
        throw new CredentialError(
          "credential_unavailable",
          "The credential vault master key is missing.",
        );
      }
    }
    const key = crypto.randomBytes(32);
    this.store.writeBytes(MASTER_KEY_FILE, Buffer.from(key.toString("base64") + "\n", "utf8"), false);
    return key;
  }

  state(backend = this.selection().backend) {
    if (backend === "encrypted_vault") {
      return "available";
    }
    if (backend === "passphrase_vault") {
      if (!this.store.exists(LOCKED_VAULT_FILE)) return "not_created";
      return this._passphraseKey ? "available" : "locked";
    }
    if (backend === "macos_keychain") {
      return this._keychainAvailable(true) ? "available" : "unavailable";
    }
    return "unavailable";
  }

  countSecrets() {
    let total = 0;
    for (const file of [VAULT_FILE, LOCKED_VAULT_FILE, KEYCHAIN_VAULT_FILE]) {
      const doc = this.store.readJson(file, null);
      if (doc && doc.items && typeof doc.items === "object") {
        total += Object.keys(doc.items).length;
      }
    }
    return total;
  }

  status(probe = false) {
    const sel = this.selection();
    let currentState = this.state(sel.backend);
    if (probe && currentState === "available") {
      const ref = this.putSecret("probe", "studio-vault-check-" + crypto.randomUUID());
      try {
        const value = this.getSecret(ref, "probe");
        if (!value.startsWith("studio-vault-check-")) {
          currentState = "unavailable";
        }
      } finally {
        this.deleteSecret(ref);
      }
    }
    return {
      schema_version: 1,
      backend: sel.backend,
      state: currentState,
      stored_count: this.countSecrets(),
      keychain_available: this._keychainAvailable(),
    };
  }

  createPassphrase(passphrase) {
    if (typeof passphrase !== "string" || passphrase.length < 12 || passphrase.length > 512) {
      throw new CredentialError(
        "credential_invalid_secret",
        "Passphrase must be at least 12 characters.",
      );
    }
    if (this.store.exists(LOCKED_VAULT_FILE)) {
      throw new CredentialError("credential_exists", "Passphrase vault already exists; unlock it instead.");
    }
    const salt = crypto.randomBytes(32);
    const key = crypto.scryptSync(passphrase, salt, 32);
    const verifier = aesEncrypt(key, "drost-studio-vault-v1");
    this.store.writeJson(LOCKED_VAULT_FILE, {
      schema_version: 1,
      salt: salt.toString("base64"),
      verifier,
      items: {},
    });
    this._passphraseKey = key;
    this.store.writeJson(METADATA_FILE, { schema_version: 1, backend: "passphrase_vault" });
    return this.status(false);
  }

  unlock(passphrase) {
    if (typeof passphrase !== "string" || !passphrase) {
      throw new CredentialError("credential_invalid_secret", "Enter the vault passphrase.");
    }
    const doc = this.store.readJson(LOCKED_VAULT_FILE, null);
    if (!doc || !doc.salt || !doc.verifier) {
      throw new CredentialError("credential_not_created", "Passphrase vault has not been created yet.");
    }
    const key = crypto.scryptSync(passphrase, Buffer.from(doc.salt, "base64"), 32);
    try {
      const check = aesDecrypt(key, doc.verifier);
      if (check !== "drost-studio-vault-v1") throw new Error("mismatch");
    } catch {
      key.fill(0);
      throw new CredentialError("credential_permission_denied", "Incorrect passphrase.");
    }
    this._passphraseKey = key;
    return this.status(false);
  }

  lock() {
    if (this._passphraseKey) {
      this._passphraseKey.fill(0);
      this._passphraseKey = null;
    }
    return this.status(false);
  }

  putSecret(purpose, plaintext) {
    if (typeof purpose !== "string" || !purpose) {
      throw new CredentialError("invalid_configuration", "Secret purpose is required.");
    }
    if (
      typeof plaintext !== "string" ||
      !plaintext.trim() ||
      plaintext.length > 8192 ||
      /[\r\n\0]/.test(plaintext.trim())
    ) {
      throw new CredentialError("api_key_required", "Enter a valid single-line credential.");
    }
    const clean = plaintext.trim();
    const backend = this.selection().backend;
    const id = crypto.randomUUID();
    const recordMeta = { purpose, created_at: new Date().toISOString() };

    if (backend === "encrypted_vault") {
      const key = this._getOrCreateMasterKey();
      const doc = this.store.readJson(VAULT_FILE, { schema_version: 1, items: {} });
      doc.items[id] = { ...recordMeta, cipher: aesEncrypt(key, clean) };
      this.store.writeJson(VAULT_FILE, doc);
    } else if (backend === "passphrase_vault") {
      if (!this.store.exists(LOCKED_VAULT_FILE)) {
        throw new CredentialError("credential_not_created", "Create and unlock the passphrase vault first.");
      }
      if (!this._passphraseKey) {
        throw new CredentialError("credential_locked", "The credential vault is locked. Unlock it under Keys.");
      }
      const doc = this.store.readJson(LOCKED_VAULT_FILE, null);
      doc.items[id] = { ...recordMeta, cipher: aesEncrypt(this._passphraseKey, clean) };
      this.store.writeJson(LOCKED_VAULT_FILE, doc);
    } else if (backend === "macos_keychain") {
      if (!this._keychainAvailable(true)) {
        throw new CredentialError("credential_unavailable", "macOS Keychain is unavailable.");
      }
      const encrypted = this.safeStorage.encryptString(clean).toString("base64");
      const doc = this.store.readJson(KEYCHAIN_VAULT_FILE, { schema_version: 1, items: {} });
      doc.items[id] = { ...recordMeta, data: encrypted };
      this.store.writeJson(KEYCHAIN_VAULT_FILE, doc);
    } else {
      throw new CredentialError("credential_unavailable", "Credential store is not configured.");
    }

    return {
      kind: "studio_secret",
      version: 1,
      id,
      purpose,
      backend,
    };
  }

  getSecret(ref, expectedPurpose = null) {
    if (!ref || ref.kind !== "studio_secret" || typeof ref.id !== "string") {
      throw new CredentialError("credential_invalid", "Invalid credential reference.");
    }
    if (expectedPurpose && ref.purpose !== expectedPurpose) {
      throw new CredentialError("credential_permission_denied", "Credential purpose mismatch.");
    }
    const backend = ref.backend || "encrypted_vault";
    if (backend === "encrypted_vault") {
      const doc = this.store.readJson(VAULT_FILE, null);
      const entry = doc?.items?.[ref.id];
      if (!entry) throw new CredentialError("credential_missing", "Stored credential was not found.");
      if (expectedPurpose && entry.purpose !== expectedPurpose) {
        throw new CredentialError("credential_permission_denied", "Credential purpose mismatch.");
      }
      return aesDecrypt(this._getOrCreateMasterKey(), entry.cipher);
    }
    if (backend === "passphrase_vault") {
      if (!this._passphraseKey) {
        throw new CredentialError("credential_locked", "The credential vault is locked. Unlock it in Settings → Keys.");
      }
      const doc = this.store.readJson(LOCKED_VAULT_FILE, null);
      const entry = doc?.items?.[ref.id];
      if (!entry) throw new CredentialError("credential_missing", "Stored credential was not found.");
      return aesDecrypt(this._passphraseKey, entry.cipher);
    }
    if (backend === "macos_keychain") {
      if (!this._keychainAvailable(true)) {
        throw new CredentialError("credential_unavailable", "macOS Keychain is unavailable.");
      }
      const doc = this.store.readJson(KEYCHAIN_VAULT_FILE, null);
      const entry = doc?.items?.[ref.id];
      if (!entry) throw new CredentialError("credential_missing", "Stored credential was not found.");
      return this.safeStorage.decryptString(Buffer.from(entry.data, "base64"));
    }
    throw new CredentialError("credential_unavailable", "Unsupported credential backend.");
  }

  deleteSecret(ref) {
    if (!ref || typeof ref.id !== "string") return;
    const file =
      ref.backend === "passphrase_vault"
        ? LOCKED_VAULT_FILE
        : ref.backend === "macos_keychain"
          ? KEYCHAIN_VAULT_FILE
          : VAULT_FILE;
    const doc = this.store.readJson(file, null);
    if (doc?.items && Object.prototype.hasOwnProperty.call(doc.items, ref.id)) {
      delete doc.items[ref.id];
      this.store.writeJson(file, doc);
    }
  }
}

module.exports = { CredentialService, CredentialError, BACKENDS };
