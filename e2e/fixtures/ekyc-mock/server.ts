import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * LOCAL VNPT eKYC upstream mock — never talks to api.idg.vnpt.vn.
 *
 * The backend proxies to whatever `Ekyc:BackendUrl` points at and treats the response as
 * authoritative evidence: every AI response is verified at finalize with `Ekyc:PublicKeyCa`.
 * This server therefore reproduces the VNPT contract exactly as the backend verifies it:
 *
 *   dataBase64 = base64(JSON payload)
 *   dataSign   = RSA-SHA256 / PKCS1v15 over UTF-8(dataBase64)   (EkycDataSignVerifier)
 *   body       = { dataBase64, dataSign, message: "ok" }
 *
 * Key material comes from run-all.ps1 (`E2E_EKYC_PRIVATE_KEY_B64`, generated per run) and never
 * from the repo. The payloads are synthetic: no CCCD photos, no real identity data.
 *
 * `addFile` returns a document hash; OCR and card-liveness return signed verdicts. The optional
 * face steps are not exercised (document-only flow, CHECK_LIVENESS_FACE=false).
 */

export const MOCK_VNPT_IDENTITY = {
  /** Matches the registrant's declared full name after backend diacritic normalization. */
  name: 'Trần Minh E2E',
  /** VNPT emits dd/MM/yyyy — backend parses it as a calendar date. */
  birthDay: '15/06/1995',
  id: '012345678901',
} as const;

export const MOCK_DOCUMENT_HASH = 'idg20261201/E2E_MOCK_document';

export interface MockVnptServer {
  url: string;
  /** Upstream paths the backend forwarded to this mock, in order. */
  calls: string[];
  close(): Promise<void>;
}

interface StartOptions {
  port?: number;
  privateKeyB64?: string;
  identity?: { name: string; birthDay: string; id: string };
}

function signPayload(privateKey: KeyObject, payloadJson: string): string {
  const dataBase64 = Buffer.from(payloadJson, 'utf8').toString('base64');
  const signature = sign('sha256', Buffer.from(dataBase64, 'utf8'), {
    key: privateKey,
    padding: 1, // RSA_PKCS1_PADDING — the padding constant EkycDataSignVerifier verifies.
  });
  return JSON.stringify({
    dataBase64,
    dataSign: signature.toString('base64'),
    message: 'ok',
  });
}

/** Payload shape probed from VNPT (see EkycVerificationService.ExtractOcrFields). */
function ocrPayload(identity: NonNullable<StartOptions['identity']>): string {
  return JSON.stringify({
    object: {
      id: identity.id,
      name: identity.name,
      birth_day: identity.birthDay,
      gender: 'Nam',
      nationality: 'Viet Nam',
      valid_date: '15/06/2040',
      tampering: { is_legal: 'yes', warning: [] },
    },
    type_document: 9,
    challengeCode: '11111',
  });
}

export async function startMockVnptServer(options: StartOptions = {}): Promise<MockVnptServer> {
  const privateKeyB64 = options.privateKeyB64 ?? process.env.E2E_EKYC_PRIVATE_KEY_B64;
  if (!privateKeyB64) {
    throw new Error(
      'E2E_EKYC_PRIVATE_KEY_B64 is missing. Run this spec through e2e/run-all.ps1 so the mock ' +
        'keypair and backend Ekyc:PublicKeyCa are generated together (never use real VNPT keys).',
    );
  }

  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({
      key: Buffer.from(privateKeyB64, 'base64'),
      format: 'der',
      type: 'pkcs8',
    });
  } catch (error) {
    throw new Error(`E2E_EKYC_PRIVATE_KEY_B64 is not a base64 PKCS8 RSA key: ${String(error)}`);
  }

  const identity = options.identity ?? MOCK_VNPT_IDENTITY;
  const calls: string[] = [];

  const server: Server = createServer((request, response) => {
    const path = (request.url ?? '').split('?')[0];
    calls.push(path);

    // Drain upload bodies (addFile) so keep-alive connections stay usable.
    request.resume();

    let body: string;
    if (path.includes('addFile')) {
      body = JSON.stringify({ object: { hash: MOCK_DOCUMENT_HASH }, message: 'ok' });
    } else if (path.includes('ocr/id')) {
      body = signPayload(privateKey, ocrPayload(identity));
    } else if (path.includes('card/liveness')) {
      body = signPayload(
        privateKey,
        JSON.stringify({ object: { liveness: 'success', liveness_msg: 'OK' }, challengeCode: '11111' }),
      );
    } else if (path.includes('face/compare')) {
      body = signPayload(
        privateKey,
        JSON.stringify({
          object: { result: 'success', msg: 'match', prob: '92.45' },
          challengeCode: '11111',
        }),
      );
    } else if (path.includes('face/liveness')) {
      body = signPayload(
        privateKey,
        JSON.stringify({ object: { liveness: 'success', liveness_msg: 'OK' }, challengeCode: '11111' }),
      );
    } else {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'not found' }));
      return;
    }

    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(body);
  });

  const port = options.port ?? Number(process.env.E2E_VNPT_MOCK_PORT ?? 5199);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });

  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    calls,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
