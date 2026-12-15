/**
 * The sequential blue ramp, steps 100 to 700, one hue, light to dark.
 *
 * These seven values were generated at a constant OKLCH hue of 255.53 degrees - the hue of the
 * normative `#2a78d6` - with strictly decreasing lightness, verified monotonic
 * (OKLab L*100: 93.1, 85.5, 76.0, 66.0, 57.5, 48.9, 40.0). Step 500 is exactly the normative
 * slot-1 light blue, which is why the ramp and the categorical slot agree.
 */
export const SEQUENTIAL_BLUE = {
  100: '#d9eaff',
  200: '#b5d2f8',
  300: '#88b4ed',
  400: '#5c94dd',
  500: '#2a78d6',
  600: '#1a5fb0',
  700: '#144784',
} as const;
