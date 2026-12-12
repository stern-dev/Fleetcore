import crypto from 'node:crypto';

export function hashGatewayToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

export function generateGatewayBearerToken() {
  const token = `fc_gw_${crypto.randomBytes(24).toString('hex')}`;
  return {
    token,
    tokenHash: hashGatewayToken(token),
    tokenPrefix: `${token.slice(0, 14)}...`,
  };
}

export function generateHmacSecret() {
  const secret = `fc_hmac_${crypto.randomBytes(24).toString('hex')}`;
  return {
    secret,
    secretPrefix: `${secret.slice(0, 14)}...`,
  };
}

export function computeWebhookHmacSignature(secret: string, rawPayload: Buffer | string): string {
  const digest = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
  return `sha256=${digest}`;
}

export function verifyWebhookHmacSignature(
  secret: string,
  rawPayload: Buffer | string,
  providedHeader: string | undefined | null
): boolean {
  if (!secret || !providedHeader) return false;
  const cleanHeader = providedHeader.trim();
  const providedHex = cleanHeader.startsWith('sha256=')
    ? cleanHeader.slice('sha256='.length).trim().toLowerCase()
    : cleanHeader.toLowerCase();

  if (!/^[0-9a-f]{64}$/.test(providedHex)) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex').toLowerCase();
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(providedHex, 'hex');

  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
