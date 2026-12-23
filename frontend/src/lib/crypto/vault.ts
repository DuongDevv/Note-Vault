import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { argon2id } from "hash-wasm";

export interface KdfParams {
  m: number; // Memory size in KiB (e.g. 65536 = 64MB)
  t: number; // Iterations (e.g. 3)
  p: number; // Parallelism (e.g. 4)
}

export const DEFAULT_KDF_PARAMS: KdfParams = {
  m: 65536,
  t: 3,
  p: 4,
};

export interface VaultSetupResult {
  accountSecretKeyHex: string;
  recoveryPhrase: string;
  kdfSaltBase64: string;
  kdfParams: KdfParams;
  encryptedVaultKey: string;
  vaultKeyIv: string;
  recoverySaltBase64: string;
  recoveryEncryptedVaultKey: string;
  recoveryVaultIv: string;
  vmk: CryptoKey;
}

export interface EncryptedNotePayload {
  contentEncrypted: string;
  contentIv: string;
  encryptedKey: string;
  keyIv: string;
}

// Memory-safe byte allocation helpers ensuring ArrayBuffer backing
export function createRandomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function toArrayBufferBytes(source: Uint8Array): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(source.byteLength);
  const copy = new Uint8Array(buffer);
  copy.set(source);
  return copy;
}

export function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text);
  const buffer = new ArrayBuffer(encoded.byteLength);
  const bytes = new Uint8Array(buffer);
  bytes.set(encoded);
  return bytes;
}

// Byte conversion helpers
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function hexToUint8Array(hex: string): Uint8Array<ArrayBuffer> {
  const matched = hex.match(/.{1,2}/g) ?? [];
  const buffer = new ArrayBuffer(matched.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < matched.length; i++) {
    bytes[i] = parseInt(matched[i], 16);
  }
  return bytes;
}

// Low-level Web Crypto AES-256-GCM primitives
export async function encryptAesGcm(
  data: Uint8Array<ArrayBuffer>,
  key: CryptoKey,
): Promise<{ ciphertextBase64: string; ivBase64: string }> {
  const iv = createRandomBytes(12);
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    data,
  );
  return {
    ciphertextBase64: uint8ArrayToBase64(new Uint8Array(encryptedBuffer)),
    ivBase64: uint8ArrayToBase64(iv),
  };
}

export async function decryptAesGcm(
  ciphertextBase64: string,
  ivBase64: string,
  key: CryptoKey,
): Promise<Uint8Array> {
  const ciphertextBytes = base64ToUint8Array(ciphertextBase64);
  const iv = base64ToUint8Array(ivBase64);
  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    ciphertextBytes,
  );
  return new Uint8Array(decryptedBuffer);
}

// Key Derivation: Argon2id (PIN + Account Secret Key -> KEK)
export async function deriveKek(
  pin: string,
  accountSecretKeyHex: string,
  saltBytes: Uint8Array<ArrayBuffer>,
  params: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<CryptoKey> {
  const rawKekBinary = await argon2id({
    password: `${pin}:${accountSecretKeyHex}`,
    salt: saltBytes,
    parallelism: params.p,
    iterations: params.t,
    memorySize: params.m,
    hashLength: 32,
    outputType: "binary",
  });

  const rawKek = toArrayBufferBytes(rawKekBinary);

  return crypto.subtle.importKey(
    "raw",
    rawKek,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

// Key Derivation: HKDF-SHA256 (24-word Recovery Phrase -> RKEK)
export async function deriveRkek(
  recoveryPhrase: string,
  saltBytes: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const normalizedPhrase = recoveryPhrase.trim().toLowerCase();
  if (!validateMnemonic(normalizedPhrase, wordlist)) {
    throw new Error("Invalid BIP-39 recovery mnemonic phrase");
  }

  const phraseBytes = encodeUtf8(normalizedPhrase);
  const baseKey = await crypto.subtle.importKey(
    "raw",
    phraseBytes,
    "HKDF",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: saltBytes,
      info: encodeUtf8("notevault-recovery-key-v1"),
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

// Key Wrapping: Wrap VMK or DEK with AES-GCM
export async function wrapKeyWithAesGcm(
  keyToWrap: CryptoKey,
  wrappingKey: CryptoKey,
): Promise<{ wrappedKeyBase64: string; ivBase64: string }> {
  const iv = createRandomBytes(12);
  const wrappedBuffer = await crypto.subtle.wrapKey(
    "raw",
    keyToWrap,
    wrappingKey,
    { name: "AES-GCM", iv, tagLength: 128 },
  );
  return {
    wrappedKeyBase64: uint8ArrayToBase64(new Uint8Array(wrappedBuffer)),
    ivBase64: uint8ArrayToBase64(iv),
  };
}

export async function unwrapKeyWithAesGcm(
  wrappedKeyBase64: string,
  ivBase64: string,
  unwrappingKey: CryptoKey,
  targetUsage: KeyUsage[],
): Promise<CryptoKey> {
  const wrappedBytes = base64ToUint8Array(wrappedKeyBase64);
  const iv = base64ToUint8Array(ivBase64);
  return crypto.subtle.unwrapKey(
    "raw",
    wrappedBytes,
    unwrappingKey,
    { name: "AES-GCM", iv, tagLength: 128 },
    { name: "AES-GCM", length: 256 },
    true,
    targetUsage,
  );
}

// Setup Vault: Generates keys, dual-wraps VMK with KEK and RKEK
export async function setupVault(
  pin: string,
  kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<VaultSetupResult> {
  // 1. Generate Account Secret Key (256-bit random)
  const accountSecretBytes = createRandomBytes(32);
  const accountSecretKeyHex = uint8ArrayToHex(accountSecretBytes);

  // 2. Generate 24-word BIP-39 Recovery Phrase
  const recoveryPhrase = generateMnemonic(wordlist, 256);

  // 3. Generate random Salts (32 bytes each)
  const kdfSaltBytes = createRandomBytes(32);
  const recoverySaltBytes = createRandomBytes(32);

  // 4. Generate random 256-bit VMK
  const vmk = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );

  // 5. Derive KEK and wrap VMK (Primary)
  const kek = await deriveKek(pin, accountSecretKeyHex, kdfSaltBytes, kdfParams);
  const primaryWrap = await wrapKeyWithAesGcm(vmk, kek);

  // 6. Derive RKEK and wrap VMK (Recovery Escrow)
  const rkek = await deriveRkek(recoveryPhrase, recoverySaltBytes);
  const recoveryWrap = await wrapKeyWithAesGcm(vmk, rkek);

  return {
    accountSecretKeyHex,
    recoveryPhrase,
    kdfSaltBase64: uint8ArrayToBase64(kdfSaltBytes),
    kdfParams,
    encryptedVaultKey: primaryWrap.wrappedKeyBase64,
    vaultKeyIv: primaryWrap.ivBase64,
    recoverySaltBase64: uint8ArrayToBase64(recoverySaltBytes),
    recoveryEncryptedVaultKey: recoveryWrap.wrappedKeyBase64,
    recoveryVaultIv: recoveryWrap.ivBase64,
    vmk,
  };
}

// Unlock Vault with PIN + local Account Secret Key
export async function unlockVault(
  pin: string,
  accountSecretKeyHex: string,
  kdfSaltBase64: string,
  kdfParams: KdfParams,
  encryptedVaultKeyBase64: string,
  vaultKeyIvBase64: string,
): Promise<CryptoKey> {
  const saltBytes = base64ToUint8Array(kdfSaltBase64);
  const kek = await deriveKek(pin, accountSecretKeyHex, saltBytes, kdfParams);
  return unwrapKeyWithAesGcm(
    encryptedVaultKeyBase64,
    vaultKeyIvBase64,
    kek,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

// Recover Vault using 24-word phrase (Bypasses PIN)
export async function recoverVault(
  recoveryPhrase: string,
  recoverySaltBase64: string,
  recoveryEncryptedVaultKeyBase64: string,
  recoveryVaultIvBase64: string,
  newPin: string,
  kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): Promise<{
  newAccountSecretKeyHex: string;
  newKdfSaltBase64: string;
  newEncryptedVaultKey: string;
  newVaultKeyIv: string;
  vmk: CryptoKey;
}> {
  const recoverySaltBytes = base64ToUint8Array(recoverySaltBase64);
  const rkek = await deriveRkek(recoveryPhrase, recoverySaltBytes);
  const vmk = await unwrapKeyWithAesGcm(
    recoveryEncryptedVaultKeyBase64,
    recoveryVaultIvBase64,
    rkek,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );

  // Generate fresh Account Secret Key and re-wrap VMK with new PIN
  const newAccountSecretBytes = createRandomBytes(32);
  const newAccountSecretKeyHex = uint8ArrayToHex(newAccountSecretBytes);
  const newKdfSaltBytes = createRandomBytes(32);

  const newKek = await deriveKek(newPin, newAccountSecretKeyHex, newKdfSaltBytes, kdfParams);
  const newWrap = await wrapKeyWithAesGcm(vmk, newKek);

  return {
    newAccountSecretKeyHex,
    newKdfSaltBase64: uint8ArrayToBase64(newKdfSaltBytes),
    newEncryptedVaultKey: newWrap.wrappedKeyBase64,
    newVaultKeyIv: newWrap.ivBase64,
    vmk,
  };
}

// Note Enveloped Encryption: Payload -> DEK -> VMK
export async function encryptNotePayload(
  rawContent: unknown,
  vmk: CryptoKey,
): Promise<EncryptedNotePayload> {
  // 1. Generate random 256-bit DEK
  const dek = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );

  // 2. Encrypt JSON stringified content with DEK
  const jsonString = JSON.stringify(rawContent);
  const contentBytes = encodeUtf8(jsonString);
  const contentEncryption = await encryptAesGcm(contentBytes, dek);

  // 3. Wrap DEK with VMK
  const keyWrap = await wrapKeyWithAesGcm(dek, vmk);

  return {
    contentEncrypted: contentEncryption.ciphertextBase64,
    contentIv: contentEncryption.ivBase64,
    encryptedKey: keyWrap.wrappedKeyBase64,
    keyIv: keyWrap.ivBase64,
  };
}

// Note Enveloped Decryption: VMK -> unwrap DEK -> decrypt Payload
export async function decryptNotePayload(
  payload: EncryptedNotePayload,
  vmk: CryptoKey,
): Promise<unknown> {
  // 1. Unwrap DEK using VMK
  const dek = await unwrapKeyWithAesGcm(
    payload.encryptedKey,
    payload.keyIv,
    vmk,
    ["decrypt"],
  );

  // 2. Decrypt content using DEK
  const decryptedBytes = await decryptAesGcm(
    payload.contentEncrypted,
    payload.contentIv,
    dek,
  );

  const jsonString = new TextDecoder().decode(decryptedBytes);
  return JSON.parse(jsonString);
}
