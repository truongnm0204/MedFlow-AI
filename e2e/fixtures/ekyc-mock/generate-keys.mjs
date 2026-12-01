#!/usr/bin/env node
/**
 * Generates the throwaway key material for the LOCAL VNPT mock used by DEMO-11.
 *
 * Output (single JSON line):
 *   publicKeyB64     — base64 DER/SPKI, becomes the backend's Ekyc__PublicKeyCa
 *   privateKeyB64    — base64 DER/PKCS8, used by fixtures/ekyc-mock/server.ts to sign payloads
 *   encryptionKeyB64 — base64 32 random bytes, becomes Ekyc__EncryptionKeyBase64
 *
 * Nothing here is a real credential: keys are generated per run and never committed.
 * run-all.ps1 calls this once, exports the values, and the mock signs the same way VNPT does
 * (RSA-SHA256 / PKCS1v15 over the verbatim dataBase64 string — see EkycDataSignVerifier).
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

process.stdout.write(
  JSON.stringify({
    publicKeyB64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKeyB64: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    encryptionKeyB64: randomBytes(32).toString('base64'),
  }),
);
