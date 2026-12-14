export function isApprovedZeroCreditImage(text: string): boolean {
  if (/video|clip|song|music|audio|rights|ownership|license|licence|agree|terms|consent|subscribe|subscription|payment|[$€£₹]/i.test(text)) return false;
  if (!/(?:\b1\s+image\b|\bone image\b|\bimages?\s*[:x×]\s*1\b)/i.test(text)) return false;
  const quotes = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:credits?|크레딧)/gi)];
  return quotes.length > 0 && quotes.every((q) => Number(q[1]) === 0);
}
