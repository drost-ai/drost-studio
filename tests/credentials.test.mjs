import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
  unlink,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { HostStore } = require("../desktop/store.cjs");
const {
  CredentialService,
  CredentialError,
} = require("../desktop/credentials.cjs");

async function vaultFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "drost-credentials-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const store = new HostStore(root);
  const vault = new CredentialService(store);
  return { store, vault };
}

test("a new vault creates a master key and can store a credential", async (t) => {
  const { vault } = await vaultFixture(t);
  const ref = vault.putSecret("test", "dummy-credential-one");
  assert.equal(vault.getSecret(ref), "dummy-credential-one");
});

test("an invalid master key is not replaced", async (t) => {
  const { store, vault } = await vaultFixture(t);
  const first = vault.putSecret("test", "dummy-credential-one");
  const keyFile = store.resolve("private-secrets/master.key");
  const original = await readFile(keyFile);
  await writeFile(keyFile, original.subarray(0, 10));
  const damaged = await readFile(keyFile);
  assert.throws(
    () => vault.putSecret("test", "dummy-credential-two"),
    (err) =>
      err instanceof CredentialError && err.code === "credential_unavailable",
  );
  assert.deepEqual(await readFile(keyFile), damaged);
  await writeFile(keyFile, original);
  assert.equal(vault.getSecret(first), "dummy-credential-one");
});

test("a missing master key is not recreated while the vault still has entries", async (t) => {
  const { store, vault } = await vaultFixture(t);
  const first = vault.putSecret("test", "dummy-credential-one");
  const keyFile = store.resolve("private-secrets/master.key");
  const original = await readFile(keyFile);
  await unlink(keyFile);
  assert.throws(
    () => vault.putSecret("test", "dummy-credential-two"),
    (err) =>
      err instanceof CredentialError && err.code === "credential_unavailable",
  );
  assert.equal(existsSync(keyFile), false);
  await writeFile(keyFile, original);
  assert.equal(vault.getSecret(first), "dummy-credential-one");
});

test("reading a credential fails closed when the master key is invalid", async (t) => {
  const { store, vault } = await vaultFixture(t);
  const first = vault.putSecret("test", "dummy-credential-one");
  const keyFile = store.resolve("private-secrets/master.key");
  const original = await readFile(keyFile);
  await writeFile(keyFile, original.subarray(0, 10));
  assert.throws(
    () => vault.getSecret(first),
    (err) =>
      err instanceof CredentialError && err.code === "credential_unavailable",
  );
  assert.deepEqual(await readFile(keyFile), original.subarray(0, 10));
});

test("a missing master key is not recreated when only the vault backup has entries", async (t) => {
  const { store, vault } = await vaultFixture(t);
  vault.putSecret("test", "dummy-credential-one");
  vault.putSecret("test", "dummy-credential-two");
  const keyFile = store.resolve("private-secrets/master.key");
  const vaultFile = store.resolve("private-secrets/vault.json");
  await unlink(keyFile);
  await unlink(vaultFile);
  assert.equal(existsSync(`${vaultFile}.bak`), true);
  assert.throws(
    () => vault.putSecret("test", "dummy-credential-three"),
    (err) =>
      err instanceof CredentialError && err.code === "credential_unavailable",
  );
  assert.equal(existsSync(keyFile), false);
});

test("a missing master key is not recreated when the vault file is null or a directory", async (t) => {
  for (const damage of ["null", "directory"]) {
    const { store, vault } = await vaultFixture(t);
    vault.putSecret("test", "dummy-credential-one");
    const keyFile = store.resolve("private-secrets/master.key");
    const vaultFile = store.resolve("private-secrets/vault.json");
    await unlink(keyFile);
    await unlink(vaultFile);
    if (damage === "null") await writeFile(vaultFile, "null\n");
    else await mkdir(vaultFile);
    assert.throws(
      () => vault.putSecret("test", "dummy-credential-two"),
      (err) =>
        err instanceof CredentialError && err.code === "credential_unavailable",
      damage,
    );
    assert.equal(existsSync(keyFile), false, damage);
  }
});
