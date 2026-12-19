export type FlowActionType = 'goto' | 'click' | 'fill' | 'select' | 'wait' | 'submitPayment';

export type FlowPostcondition =
  | {
      type: 'cartCountDelta';
      selector: string;
      delta: number;
    }
  | {
      type: 'lineItemTotalEqualsSum';
      itemPricesSelector: string;
      totalSelector: string;
    }
  | {
      type: 'urlPattern';
      pattern: string;
    }
  | {
      type: 'networkStatus';
      urlSubstring: string;
      expectedStatus: number;
    }
  | {
      type: 'elementVisible';
      selector: string;
    };

export interface FlowStep {
  id: string;
  label: string;
  action: FlowActionType;
  target: string;
  input?: string;
  expect: FlowPostcondition[];
}

export interface FlowSpec {
  id: string;
  name: string;
  kind: 'cart' | 'checkout' | 'custom';
  steps: FlowStep[];
}

export const BUILT_IN_CART_FLOW: FlowSpec = {
  id: 'builtin-cart-lifecycle',
  name: 'E-Commerce Cart Lifecycle',
  kind: 'cart',
  steps: [
    {
      id: 'add-to-cart',
      label: 'Add item to cart',
      action: 'click',
      target: '[data-testid="add-to-cart"], button:has-text("Add to Cart")',
      expect: [{ type: 'cartCountDelta', selector: '[data-testid="cart-count"]', delta: 1 }],
    },
    {
      id: 'update-qty',
      label: 'Update quantity',
      action: 'fill',
      target: '[data-testid="cart-qty"], input[name="quantity"]',
      input: '2',
      expect: [
        {
          type: 'lineItemTotalEqualsSum',
          itemPricesSelector: '[data-testid="line-item-subtotal"]',
          totalSelector: '[data-testid="cart-total"]',
        },
      ],
    },
    {
      id: 'remove-item',
      label: 'Remove item from cart',
      action: 'click',
      target: '[data-testid="remove-item"], button:has-text("Remove")',
      expect: [{ type: 'cartCountDelta', selector: '[data-testid="cart-count"]', delta: -2 }],
    },
  ],
};

export const BUILT_IN_CHECKOUT_FLOW: FlowSpec = {
  id: 'builtin-checkout-boundary',
  name: 'Checkout to Payment Boundary',
  kind: 'checkout',
  steps: [
    {
      id: 'add-for-checkout',
      label: 'Add item to cart',
      action: 'click',
      target: '[data-testid="add-to-cart"], button:has-text("Add to Cart")',
      expect: [{ type: 'cartCountDelta', selector: '[data-testid="cart-count"]', delta: 1 }],
    },
    {
      id: 'proceed-checkout',
      label: 'Proceed to checkout',
      action: 'click',
      target: '[data-testid="checkout-cta"], a:has-text("Checkout"), button:has-text("Checkout")',
      expect: [{ type: 'urlPattern', pattern: '/checkout' }],
    },
    {
      id: 'submit-payment',
      label: 'Submit Payment',
      action: 'submitPayment',
      target: '[data-testid="pay-button"], button:has-text("Pay")',
      expect: [{ type: 'networkStatus', urlSubstring: '/api/', expectedStatus: 200 }],
    },
  ],
};
