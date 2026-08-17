/**
 * react-native-svg stub for the node "logic" Jest project.
 *
 * The real react-native-svg destructures `Touchable.Mixin` from react-native at
 * import time (SvgTouchableMixin). The logic-env tests each install their own
 * PARTIAL `jest.mock('react-native', ...)` that omits `Touchable`, so importing
 * any SVG line-icon (e.g. CloseIcon) transitively crashed the whole suite at
 * module load — even though these pure-logic tests never assert on SVG output.
 *
 * This no-op component stub keeps the module graph importable. Scoped to the
 * "logic" project only (jest.config.js moduleNameMapper) — the "rntl" project
 * still transforms and renders the REAL react-native-svg.
 */
const stub = function SvgStub() {
  return null;
};

const NAMES = [
  'Svg', 'Path', 'Circle', 'Rect', 'G', 'Line', 'Polygon', 'Polyline',
  'Ellipse', 'Text', 'TSpan', 'Defs', 'LinearGradient', 'RadialGradient',
  'Stop', 'ClipPath', 'Mask', 'Use', 'Symbol', 'Image', 'Pattern',
];

module.exports = stub;
module.exports.default = stub;
NAMES.forEach((n) => {
  module.exports[n] = stub;
});
