// One easing specification for native keyframes and Effects-track camera motion.
const SPRING_END = 1 - Math.exp(-7) * 8;
export const EASINGS = {
  linear: (p) => p,
  in: (p) => p * p * p,
  out: (p) => 1 - (1 - p) ** 3,
  inout: (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2),
  spring: (p) => (1 - Math.exp(-7 * p) * (1 + 7 * p)) / SPRING_END,
  sine: (p) => (1-Math.cos(Math.PI*p))/2,
  back: (p) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2,
};
