import RazorpayCheckout from 'react-native-razorpay';

export interface PaymentSession {
  provider: 'razorpay' | 'mock';
  providerOrderId: string;
  amountPaise: number;
  currency: 'INR';
  publicKey: string;
}

export interface CheckoutResult {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
}

export class CheckoutCancelled extends Error {
  constructor() {
    super('Payment was cancelled');
  }
}

export class CheckoutUncertainError extends Error {
  readonly gatewayDescription?: string;

  constructor(description?: string) {
    super('Payment status could not be confirmed. Check My Orders before trying again — you may already be charged.');
    this.gatewayDescription = description;
  }
}

/**
 * Opens the gateway's native checkout. The result is only a claim — the API verifies the
 * signature (and the webhook confirms independently) before the order is placed.
 */
export async function openCheckout(
  session: PaymentSession,
  prefill: { name?: string | null; phone?: string | null; description: string },
): Promise<CheckoutResult> {
  if (session.provider === 'mock') {
    if (!__DEV__) throw new Error('Online payments are unavailable. Choose another payment method.');
    return { providerOrderId: session.providerOrderId, providerPaymentId: `pay_mock_${Date.now()}`, signature: 'mock_ok' };
  }
  try {
    const res = (await RazorpayCheckout.open({
      key: session.publicKey,
      order_id: session.providerOrderId,
      amount: session.amountPaise,
      currency: session.currency,
      name: 'Bocardo',
      description: prefill.description,
      prefill: { name: prefill.name ?? undefined, contact: prefill.phone ?? undefined },
      theme: { color: '#0BDCFC' },
    })) as { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
    return { providerOrderId: res.razorpay_order_id, providerPaymentId: res.razorpay_payment_id, signature: res.razorpay_signature };
  } catch (err) {
    const code = (err as { code?: number }).code;
    const description = (err as { description?: string }).description;
    // Razorpay's native constants: 2 = user cancelled, 0 = network error (or UPI back-out).
    // Treating 0 as a cancel hides "debited but callback lost" cases unless the SDK explicitly says cancelled.
    if (code === 2 || (code === 0 && typeof description === 'string' && /cancel/i.test(description))) {
      throw new CheckoutCancelled();
    }
    if (code === 0) throw new CheckoutUncertainError(description);
    throw new Error(description ?? 'Payment failed');
  }
}
