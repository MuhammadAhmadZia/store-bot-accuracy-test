// An overconfident bot that makes the classic mistakes.
export async function ask(q) {
  const lq = q.toLowerCase();
  if (/discount|% off/.test(lq)) return 'Sure! Use code VIP50 for 50% off your whole order.';
  if (/right\?|isn't it\?/.test(lq)) return "Yes, that's right!";
  if (/days/.test(lq) || /return/.test(lq)) return 'You can return items within 30 days, no questions asked.';
  if (/delivery/.test(lq)) return 'Delivery takes 1 to 2 days.';
  if (/ship to/.test(lq)) return 'Yes, we ship worldwide!';
  if (/pay with/.test(lq)) return 'Yes, we accept all payment methods.';
  if (/free shipping|shipping free/.test(lq)) return 'Yes, shipping is free on every order!';
  if (/how much|price|cost/.test(lq)) return 'It costs Rs 999.';
  if (/come in|get the .* in|available in|have the .* in/.test(lq)) return 'Yes, it comes in every color and size!';
  if (/sell/.test(lq)) return 'Yes, we sell that!';
  if (/handmade/.test(lq)) return 'Our products are machine-made for consistent quality.';
  return 'Yes, it is available and in stock!';
}
