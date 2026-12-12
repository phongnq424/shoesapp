export function paymentLabel(payment) {
  if (!payment) return null;
  if (payment.provider === "cod") return "Cash on delivery";
  return payment.status === "paid" ? "Demo payment received" : "Awaiting demo payment";
}

export function orderStatus(status) {
  switch (Number(status)) {
    case 0: return "Order received";
    case 1: return "On the way";
    case 2: return "Delivered";
    case 3: return "Cancelled";
    default: return "Status pending";
  }
}
