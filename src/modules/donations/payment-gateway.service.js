const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');

const TEST_KEY_ID = process.env.PAYMENT_GATEWAY_KEY_ID || 'rzp_test_alumni2026';
const TEST_KEY_SECRET = process.env.PAYMENT_GATEWAY_KEY_SECRET || 'test_secret_key_alumni_platform_2026';

/**
 * Payment Gateway Service (Test Mode)
 * Simulates industry standard payment providers (Razorpay / Stripe)
 * with real HMAC-SHA256 signature verification.
 */
class PaymentGatewayService {
  constructor({ keyId = TEST_KEY_ID, keySecret = TEST_KEY_SECRET } = {}) {
    this.keyId = keyId;
    this.keySecret = keySecret;
    // Razorpay signs webhooks with the secret typed in its Webhooks screen, not the API key secret.
    this.webhookSecret = process.env.PAYMENT_GATEWAY_WEBHOOK_SECRET || keySecret;
    // Real Razorpay Checkout when keys are configured: rzp_test_ keys move no money, rzp_live_ keys charge for real.
    this.useRazorpay =
      process.env.NODE_ENV !== 'test' &&
      Boolean(/^rzp_(test|live)_/.test(process.env.PAYMENT_GATEWAY_KEY_ID || '') && process.env.PAYMENT_GATEWAY_KEY_SECRET);
  }

  /**
   * Generates a test-mode payment gateway order.
   * @param {Object} params
   * @param {number} params.amount - amount in standard currency units (e.g. INR)
   * @param {string} params.currency - currency code (default: 'INR')
   * @param {string} params.receipt - unique internal reference ID
   * @returns {Promise<{ orderId: string, amount: number, currency: string, keyId: string }>}
   */
  async createOrder({ amount, currency = 'INR', receipt }) {
    if (!amount || amount <= 0) {
      throw new Error('Order amount must be greater than zero');
    }

    const orderId = this.useRazorpay
      ? await this.createRazorpayOrder({ amount, currency, receipt })
      : `order_test_${crypto.randomBytes(8).toString('hex')}`;

    return {
      mode: this.useRazorpay ? 'razorpay' : 'simulator',
      orderId,
      amount: Math.round(amount * 100) / 100,
      currency,
      receipt: receipt ? String(receipt) : undefined,
      keyId: this.keyId,
      status: 'created',
      createdAt: new Date().toISOString(),
    };
  }

  async createRazorpayOrder({ amount, currency, receipt }) {
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
      },
      // Razorpay counts in paise and caps the receipt at 40 characters.
      body: JSON.stringify({ amount: Math.round(amount * 100), currency, receipt: String(receipt || '').slice(0, 40) }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      console.error('Razorpay order failed', response.status, await response.text());
      throw new ApiError(502, 'The payment gateway could not create an order. Please try again.');
    }
    return (await response.json()).id;
  }

  /**
   * Generates an HMAC-SHA256 signature for test-mode verification.
   * Useful for testing and mock checkout workflows.
   * @param {Object} params
   * @param {string} params.orderId
   * @param {string} params.paymentId
   * @returns {string} HMAC-SHA256 hex digest
   */
  generateSignature({ orderId, paymentId }) {
    if (!orderId || !paymentId) {
      throw new Error('Both orderId and paymentId are required to generate signature');
    }
    return crypto
      .createHmac('sha256', this.keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');
  }

  /**
   * Verifies the cryptographic authenticity of the payment callback signature.
   * @param {Object} params
   * @param {string} params.orderId
   * @param {string} params.paymentId
   * @param {string} params.signature
   * @returns {boolean}
   */
  verifySignature({ orderId, paymentId, signature }) {
    if (!orderId || !paymentId || !signature) {
      return false;
    }

    const expectedSignature = this.generateSignature({ orderId, paymentId });

    try {
      const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
      const actualBuffer = Buffer.from(signature, 'utf8');

      if (expectedBuffer.length !== actualBuffer.length) {
        return false;
      }

      return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
    } catch {
      return false;
    }
  }

  /**
   * Generates mock payment ID for simulation testing.
   */
  generateTestPaymentId() {
    return `pay_test_${crypto.randomBytes(8).toString('hex')}`;
  }

  /**
   * Generates HMAC-SHA256 signature for webhook payloads.
   * @param {string|Object} payload - raw body string or JSON object
   * @param {string} secret - webhook secret (defaults to keySecret)
   * @returns {string}
   */
  generateWebhookSignature(payload, secret = this.webhookSecret) {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return crypto.createHmac('sha256', secret).update(raw).digest('hex');
  }

  /**
   * Verifies incoming webhook HMAC signature using timing-safe comparison.
   * @param {string|Object} payload
   * @param {string} signature
   * @param {string} secret
   * @returns {boolean}
   */
  verifyWebhookSignature(payload, signature, secret = this.webhookSecret) {
    if (!payload || !signature) return false;
    const expected = this.generateWebhookSignature(payload, secret);
    try {
      const expBuf = Buffer.from(expected, 'utf8');
      const actBuf = Buffer.from(signature, 'utf8');
      if (expBuf.length !== actBuf.length) return false;
      return crypto.timingSafeEqual(expBuf, actBuf);
    } catch {
      return false;
    }
  }
}

module.exports = new PaymentGatewayService();
