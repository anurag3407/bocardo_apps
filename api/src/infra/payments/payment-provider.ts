export interface CreatedPaymentOrder {
  providerOrderId: string;
  amountPaise: number;
  currency: 'INR';
  /** Public key the app passes to the checkout SDK. */
  publicKey: string;
}

export interface ProviderRefund {
  providerRefundId: string;
  status: 'pending' | 'processed' | 'failed';
}

export interface PaymentProvider {
  readonly name: 'razorpay' | 'mock';
  /** Public key the apps pass to the checkout SDK. */
  readonly publicKey: string;
  createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<CreatedPaymentOrder>;
  /** Signature returned to the app after checkout. Never trust the client without this. */
  verifyPaymentSignature(input: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  }): boolean;
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
  /**
   * Provider-side reconciliation for an order whose webhook may have been lost.
   * Returns the captured payment, or null when nothing has been captured yet.
   * Must throw (not return null) when the provider cannot be reached.
   */
  findCapturedPayment(
    providerOrderId: string,
  ): Promise<{ providerPaymentId: string; amountPaise: number; method: string | null } | null>;
  refund(input: {
    /** Reuse the internal refund UUID even after ambiguous network errors. */
    idempotencyKey: string;
    providerPaymentId: string;
    amountPaise: number;
    notes: Record<string, string>;
  }): Promise<ProviderRefund>;
  checkRefund(input: {
    providerRefundId: string;
    providerPaymentId: string;
    amountPaise: number;
  }): Promise<ProviderRefund>;
}

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
