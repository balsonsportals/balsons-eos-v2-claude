// Indian-system amount in words, as on the locked PO and payslips: "Rupees Sixty One Thousand Six Only".
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function two(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''); }
function three(n) { const h = Math.floor(n / 100), r = n % 100; return (h ? ONES[h] + ' Hundred' + (r ? ' ' : '') : '') + (r ? two(r) : ''); }
export function inWords(amount) {
  const neg = amount < 0; let n = Math.abs(Math.round(amount * 100)), paise = n % 100; n = Math.floor(n / 100);
  if (n === 0 && paise === 0) return 'Rupees Zero Only';
  const parts = []; const cr = Math.floor(n / 10000000); n %= 10000000; const lk = Math.floor(n / 100000); n %= 100000; const th = Math.floor(n / 1000); n %= 1000;
  if (cr) parts.push(three(cr) + ' Crore'); if (lk) parts.push(two(lk) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (n) parts.push(three(n));
  return (neg ? 'Minus ' : '') + 'Rupees ' + parts.join(' ') + (paise ? ' and ' + two(paise) + ' Paise' : '') + ' Only';
}
export const inr = (x) => (x === null || x === undefined || x === '' ? '' : Number(x).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
