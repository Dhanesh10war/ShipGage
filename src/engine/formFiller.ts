import type { A11yNode } from '../types';

/**
 * Generates safe, context-aware synthetic values for discovered form fields
 * without triggering destructive mutations or malformed data rejections.
 */
export function generateSyntheticValue(node: A11yNode): string {
  if (node.role === 'combobox' && node.options && node.options.length > 0) {
    const nonEmpty = node.options.find((opt) => opt.trim().length > 0);
    return nonEmpty ?? node.options[0];
  }

  const descriptor = [node.inputType, node.label, node.name, node.placeholder, node.id]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (node.inputType === 'email' || descriptor.includes('email')) {
    return 'test+qaforge@example.com';
  }
  if (
    node.inputType === 'password' ||
    descriptor.includes('password') ||
    descriptor.includes('passcode')
  ) {
    return 'SecurePassword123!';
  }
  if (node.inputType === 'tel' || descriptor.includes('phone') || descriptor.includes('mobile')) {
    return '(555) 019-2834';
  }
  if (node.inputType === 'url' || descriptor.includes('website') || descriptor.includes('url')) {
    return 'https://staging.example.com';
  }
  if (
    node.inputType === 'search' ||
    descriptor.includes('search') ||
    descriptor.includes('filter')
  ) {
    return 'enterprise analytics';
  }
  if (descriptor.includes('cvc') || descriptor.includes('cvv')) {
    return '424';
  }
  if (descriptor.includes('card') || descriptor.includes('credit')) {
    return '4242424242424242';
  }
  if (descriptor.includes('zip') || descriptor.includes('postal')) {
    return '94107';
  }
  if (
    descriptor.includes('otp') ||
    descriptor.includes('totp') ||
    descriptor.includes('verification')
  ) {
    return '123456';
  }
  if (descriptor.includes('slug') || descriptor.includes('subdomain')) {
    return 'acme-staging';
  }
  if (descriptor.includes('webhook')) {
    return 'https://hooks.example.com/qaforge';
  }
  if (
    descriptor.includes('coupon') ||
    descriptor.includes('promo') ||
    descriptor.includes('voucher')
  ) {
    return 'QAFORGE20';
  }
  if (
    node.inputType === 'number' ||
    descriptor.includes('amount') ||
    descriptor.includes('qty') ||
    descriptor.includes('count')
  ) {
    return '2';
  }
  if (node.inputType === 'date' || descriptor.includes('date')) {
    return '2026-12-01';
  }
  if (descriptor.includes('address') || descriptor.includes('street')) {
    return 'Sample Street 12';
  }
  if (
    descriptor.includes('company') ||
    descriptor.includes('workspace') ||
    descriptor.includes('org')
  ) {
    return 'Acme SaaS Staging';
  }
  if (descriptor.includes('name')) {
    return 'Alex Rivera';
  }
  if (
    descriptor.includes('review') ||
    descriptor.includes('comment') ||
    descriptor.includes('title') ||
    descriptor.includes('headline')
  ) {
    return 'Automated QA verification check';
  }

  return 'QAForge Sample Input';
}

/**
 * Fills an HTML input, textarea, or select element in DOM contexts and dispatches
 * standard input/change events so reactive frameworks (React/Vue/vanilla) update state.
 */
export function applySyntheticInputToElement(el: Element, value: string): void {
  const tag = el.tagName.toLowerCase();
  if (tag === 'select') {
    const select = el as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }

  if (tag === 'input' || tag === 'textarea') {
    const input = el as HTMLInputElement | HTMLTextAreaElement;
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      (input as HTMLInputElement).checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor?.set) {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
