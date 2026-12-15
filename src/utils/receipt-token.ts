import * as crypto from 'crypto';

/**
 * Stateless signed token to share a single order receipt without a session
 * (the admin panel sends the buyer a link over WhatsApp or email). It is an
 * HMAC over the order id with the server secret: cannot be forged, cannot be
 * reused for another order, and needs no extra table.
 */
function receiptSecret(): string {
  const secret = process.env.RECEIPT_LINK_SECRET ?? process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }
  return secret;
}

export function signReceiptToken(orderId: string): string {
  return crypto
    .createHmac('sha256', receiptSecret())
    .update(`receipt:${orderId}`)
    .digest('base64url');
}

export function verifyReceiptToken(orderId: string, token: string): boolean {
  if (!orderId || !token) return false;
  try {
    const expected = Buffer.from(signReceiptToken(orderId));
    const given = Buffer.from(token);
    return (
      expected.length === given.length &&
      crypto.timingSafeEqual(expected, given)
    );
  } catch {
    return false;
  }
}
